
// 苗栗路況通 6.1

import {
    connectFirebase,
    uploadReport,
    deleteCloudReport
} from "./firebase.js?v=60";

const $ = id => document.getElementById(id);

const STORAGE = "miaoliPersonalV6";

const ROADS = [
    "中正路", "中山路", "民族路",
    "復興路", "恭敬路", "新東街", "至公路"
];

const COLORS = {
    "道路施工": "#f59e0b",
    "交通事故": "#dc2626",
    "交通阻塞": "#9333ea",
    "道路封閉": "#111827",
    "其他路況": "#2563eb"
};

let dispatch;
let uid = "";
let ready = false;
let addresses = {};

let state = {
    reports: [],
    routes: [],
    notifications: [],
    routeStatus: {},
    summary: {}
};

let drawMode = "";
let drawMethod = "point";
let finishedMode = "";

let points = [];
let drawing = false;
let pointerId = null;
let drawingVersion = 0;

let analysisVersion = 0;
let analysisQueue = Promise.resolve();

let dismissedAlert = "";
let displayedAlternative = "";

const alternatives = new Map();

const map = L.map("map").setView(
    [24.55, 120.818], 15
);

L.tileLayer(
    "https://tile.openstreetmap.org/{z}/{x}/{y}.png",
    {
        maxZoom: 19,
        attribution: "&copy; OpenStreetMap contributors"
    }
).addTo(map);

const reportLayer = L.layerGroup().addTo(map);
const routeLayer = L.layerGroup().addTo(map);
const alternativeLayer = L.layerGroup().addTo(map);
const drawLayer = L.layerGroup().addTo(map);

const mapElement = $("map");


// ================================
// 基礎工具
// ================================

function escapeHTML(value) {
    return String(value ?? "").replace(
        /[&<>"']/g,
        c => ({
            "&": "&amp;",
            "<": "&lt;",
            ">": "&gt;",
            '"': "&quot;",
            "'": "&#39;"
        })[c]
    );
}

function toast(message, urgent = false) {

    $("toast").textContent = message;
    $("toast").hidden = false;

    $("toast").classList.toggle(
        "urgent", urgent
    );

    clearTimeout(toast.timer);

    toast.timer = setTimeout(() => {
        $("toast").hidden = true;
    }, urgent ? 10000 : 5000);
}

function savedData() {
    try {
        return JSON.parse(
            localStorage.getItem(STORAGE) || "{}"
        );
    } catch {
        return {};
    }
}

function savePersonal() {
    try {
        localStorage.setItem(
            STORAGE,
            JSON.stringify({
                routes: state.routes,
                notifications: state.notifications
            })
        );
    } catch (error) {
        console.error(error);
    }
}

function callPython(request) {

    if (!dispatch) {
        throw new Error("Python 尚未完成初始化");
    }

    const result = JSON.parse(
        dispatch(JSON.stringify(request))
    );

    if (!result.ok) {
        throw new Error(result.error);
    }

    return result;
}

function applyState(result, notify = false) {

    const oldIds = new Set(
        state.notifications.map(n => n.id)
    );

    state = result;

    savePersonal();
    render();

    if (notify) {

        const fresh = state.notifications.filter(
            n => !oldIds.has(n.id)
        );

        if (fresh.length) {

            dismissedAlert = "";

            renderAlert();

            $("bell").classList.remove("ringing");

            void $("bell").offsetWidth;

            $("bell").classList.add("ringing");

            toast(
                fresh.length === 1
                    ? fresh[0].message
                    : `收到 ${fresh.length} 則新路況警告`,
                true
            );
        }
    }
}

function formatTime(value) {
    return new Date(value).toLocaleString("zh-TW");
}

function delay(ms) {
    return new Promise(resolve =>
        setTimeout(resolve, ms)
    );
}

function distanceBetween(a, b) {
    return map.distance(
        L.latLng(a),
        L.latLng(b)
    );
}


// ================================
// 門牌資料
// ================================

function updateAddresses() {

    const road = $("road").value;

    const numbers = Object.keys(
        addresses[road] || {}
    ).sort((a, b) =>
        a.localeCompare(
            b, "zh-TW", { numeric: true }
        )
    );

    for (const id of ["start", "end"]) {

        const select = $(id);

        select.replaceChildren(
            new Option("請選擇門牌", "")
        );

        for (const number of numbers) {
            select.add(new Option(number, number));
        }
    }

    $("hint").textContent = numbers.length
        ? "請選擇起始及結束門牌"
        : "可繪製異常路段，自動辨識附近門牌";
}

function setDetectedNumber(id, number) {

    if (!number) return;

    const select = $(id);

    if (![...select.options].some(
        option => option.value === number
    )) {
        select.add(new Option(number, number));
    }

    select.value = number;
}

$("road").onchange = updateAddresses;


// ================================
// 雙繪製模式
// ================================

function restoreMapControls() {

    if (
        pointerId !== null
        && mapElement.hasPointerCapture(pointerId)
    ) {
        mapElement.releasePointerCapture(pointerId);
    }

    pointerId = null;

    map.dragging.enable();
    map.doubleClickZoom.enable();

    if (map.touchZoom) {
        map.touchZoom.enable();
    }

    mapElement.classList.remove(
        "drawing-point",
        "drawing-free"
    );
}

function updateDrawingButtons() {

    $("finish").disabled =
        !drawing || points.length < 2;

    $("undo").disabled =
        !drawing || points.length === 0;

    $("cancel").disabled =
        !drawing && !finishedMode;

    $("saveRoute").disabled =
        finishedMode !== "route";

    $("pointMode").classList.toggle(
        "selected",
        drawMethod === "point"
    );

    $("freeMode").classList.toggle(
        "selected",
        drawMethod === "free"
    );

    $("draw").classList.toggle(
        "selected",
        drawMode === "report"
    );

    $("drawRoute").classList.toggle(
        "selected",
        drawMode === "route"
    );
}

function resetDrawing() {

    drawingVersion++;

    drawing = false;
    drawMode = "";
    finishedMode = "";
    points = [];

    drawLayer.clearLayers();

    restoreMapControls();

    $("drawHint").textContent =
        "請選擇繪製用途與繪製方式";

    $("finish").textContent =
        "完成繪製";

    updateDrawingButtons();
}

function configureDrawingMethod() {

    restoreMapControls();

    if (!drawing) return;

    map.doubleClickZoom.disable();

    if (drawMethod === "free") {

        map.dragging.disable();

        if (map.touchZoom) {
            map.touchZoom.disable();
        }

        mapElement.classList.add("drawing-free");

        $("drawHint").textContent =
            "按住滑鼠左鍵或手指沿道路畫線，放開後可按完成繪製。";

    } else {

        mapElement.classList.add("drawing-point");

        $("drawHint").textContent =
            "沿著道路逐點點擊，至少選擇兩個位置。";
    }
}

function startDrawing(mode) {

    if (!ready) {
        toast("系統尚未完成初始化");
        return;
    }

    resetDrawing();

    drawMode = mode;
    drawing = true;

    if (mode === "report") {

        $("start").value = "";
        $("end").value = "";

        $("finish").textContent =
            "完成並辨識道路";

    } else {

        $("finish").textContent =
            "完成常用路線";
    }

    configureDrawingMethod();
    updateDrawingButtons();
}

function setDrawingMethod(method) {

    drawMethod = method;

    configureDrawingMethod();
    updateDrawingButtons();
}

function redrawDraft() {

    drawLayer.clearLayers();

    if (!points.length) {

        updateDrawingButtons();

        return;
    }

    const color = drawMode === "route"
        ? "#2563eb"
        : "#eab308";

    L.polyline(points, {
        color,
        weight: 6,
        lineCap: "round",
        lineJoin: "round",
        interactive: false
    }).addTo(drawLayer);

    L.circleMarker(points[0], {
        radius: 6,
        color: "#142438",
        fillColor: "white",
        fillOpacity: 1,
        interactive: false
    }).addTo(drawLayer);

    if (points.length > 1) {

        L.circleMarker(
            points[points.length - 1],
            {
                radius: 5,
                color,
                fillColor: color,
                fillOpacity: 1,
                interactive: false
            }
        ).addTo(drawLayer);
    }

    updateDrawingButtons();
}

function addPoint(point, minDistance = 0) {

    if (points.length >= 1500) {

        $("drawHint").textContent =
            "已達繪製點數上限，請完成繪製。";

        return;
    }

    if (points.length) {

        const previous = points[points.length - 1];

        if (
            distanceBetween(previous, point)
            < minDistance
        ) {
            return;
        }
    }

    points.push(point);

    redrawDraft();
}

map.on("click", event => {

    if (!drawing || drawMethod !== "point") {
        return;
    }

    addPoint([
        event.latlng.lat,
        event.latlng.lng
    ], 1);
});

function pointerToPoint(event) {

    const position = map.mouseEventToLatLng(event);

    return [
        position.lat,
        position.lng
    ];
}

mapElement.addEventListener(
    "pointerdown",
    event => {

        if (!drawing || drawMethod !== "free") {
            return;
        }

        if (event.target.closest(".leaflet-control")) {
            return;
        }

        if (event.button !== 0 || pointerId !== null) {
            return;
        }

        event.preventDefault();
        event.stopPropagation();

        const point = pointerToPoint(event);

        if (
            points.length
            && distanceBetween(
                points[points.length - 1],
                point
            ) > 20
        ) {
            toast("請從上一段線條的終點繼續繪製");
            return;
        }

        pointerId = event.pointerId;

        mapElement.setPointerCapture(pointerId);

        addPoint(point, 2);
    },
    { passive: false }
);

mapElement.addEventListener(
    "pointermove",
    event => {

        if (
            !drawing
            || drawMethod !== "free"
            || event.pointerId !== pointerId
        ) {
            return;
        }

        event.preventDefault();

        addPoint(pointerToPoint(event), 4);
    },
    { passive: false }
);

function stopPointer(event) {

    if (event.pointerId !== pointerId) {
        return;
    }

    if (
        event.type === "pointerup"
        && drawing
        && drawMethod === "free"
    ) {
        addPoint(pointerToPoint(event), 2);
    }

    if (mapElement.hasPointerCapture(pointerId)) {
        mapElement.releasePointerCapture(pointerId);
    }

    pointerId = null;

    updateDrawingButtons();
}

mapElement.addEventListener(
    "pointerup", stopPointer
);

mapElement.addEventListener(
    "pointercancel", stopPointer
);

mapElement.addEventListener(
    "lostpointercapture",
    () => {
        pointerId = null;
    }
);

$("draw").onclick =
    () => startDrawing("report");

$("drawRoute").onclick =
    () => startDrawing("route");

$("pointMode").onclick =
    () => setDrawingMethod("point");

$("freeMode").onclick =
    () => setDrawingMethod("free");

$("undo").onclick = () => {

    if (!drawing) return;

    points.pop();

    redrawDraft();
};

$("cancel").onclick = resetDrawing;

$("reset").onclick = () => {

    map.setView(
        [24.55, 120.818], 15
    );
};

$("finish").onclick = async () => {

    if (!drawing || points.length < 2) {

        toast("請至少繪製兩個位置");

        return;
    }

    drawing = false;

    finishedMode = drawMode;

    restoreMapControls();

    updateDrawingButtons();

    if (finishedMode === "report") {

        await identifyRoad();

    } else {

        $("drawHint").textContent =
            "常用路線繪製完成，請輸入路線名稱並儲存。";

        $("routeName").focus();
    }
};


// ================================
// 自動道路與門牌辨識
// ================================

let reverseQueue = Promise.resolve();

const reverseCache = new Map();

function reverseGeocode(point) {

    const key = point.map(
        v => v.toFixed(5)
    ).join(",");

    if (reverseCache.has(key)) {

        return Promise.resolve(
            reverseCache.get(key)
        );
    }

    const task = reverseQueue.then(async () => {

        const url = new URL(
            "https://nominatim.openstreetmap.org/reverse"
        );

        url.search = new URLSearchParams({
            format: "jsonv2",
            lat: point[0],
            lon: point[1],
            zoom: 18,
            addressdetails: 1,
            "accept-language": "zh-TW"
        });

        const response = await fetch(url, {
            signal: AbortSignal.timeout(10000)
        });

        if (!response.ok) {

            throw new Error(
                "道路辨識服務暫時無法使用"
            );
        }

        const data = await response.json();

        const address = data.address || {};

        const roadText = [
            address.road,
            address.pedestrian,
            address.residential
        ].filter(Boolean).join(" ");

        const result = {
            road: ROADS.find(
                road => roadText.includes(road)
            ) || "",
            number: address.house_number || ""
        };

        reverseCache.set(key, result);

        return result;
    });

    reverseQueue = task
        .catch(() => {})
        .then(() => delay(1200));

    return task;
}

async function identifyRoad() {

    if (finishedMode !== "report") {
        return;
    }

    const version = drawingVersion;

    const first = points[0];
    const last = points[points.length - 1];

    $("submit").disabled = true;

    $("drawHint").textContent =
        "正在自動辨識起始位置……";

    try {

        const start = await reverseGeocode(first);

        if (version !== drawingVersion) return;

        $("drawHint").textContent =
            "正在自動辨識結束位置……";

        const end = await reverseGeocode(last);

        if (version !== drawingVersion) return;

        let road = "";

        if (start.road && start.road === end.road) {

            road = start.road;

        } else {

            $("drawHint").textContent =
                "正在確認路段中央的道路名稱……";

            const middleIndex = Math.floor(
                (points.length - 1) / 2
            );

            const a = points[middleIndex];

            const b = points[
                Math.min(
                    middleIndex + 1,
                    points.length - 1
                )
            ];

            const middle = [
                (a[0] + b[0]) / 2,
                (a[1] + b[1]) / 2
            ];

            const result = await reverseGeocode(
                middle
            );

            if (version !== drawingVersion) return;

            road = result.road;
        }

        if (road) {

            $("road").value = road;

            updateAddresses();

            if (start.road === road) {
                setDetectedNumber(
                    "start", start.number
                );
            }

            if (end.road === road) {
                setDetectedNumber(
                    "end", end.number
                );
            }

            $("drawHint").textContent =
                `已辨識道路：${road}，請確認左側道路與門牌後送出通報。`;

            toast("道路辨識完成");

        } else {

            $("drawHint").textContent =
                "畫線已保留，無法確認道路，請手動選擇道路。";
        }

    } catch (error) {

        if (version === drawingVersion) {

            $("drawHint").textContent =
                "道路辨識暫時失敗，仍可手動選擇道路並送出通報。";
        }

    } finally {

        if (version === drawingVersion) {

            $("submit").disabled = !ready;
        }
    }
}


// ================================
// 路況通報
// ================================

$("form").onsubmit = async event => {

    event.preventDefault();

    if (!ready) return;

    if (drawing) {

        toast("請先完成目前的繪製");

        return;
    }

    $("submit").disabled = true;

    try {

        const result = callPython({
            action: "submit",
            data: {
                road: $("road").value,
                type: $("type").value,
                startNumber: $("start").value,
                endNumber: $("end").value,
                description: $("description").value,
                points: finishedMode === "report"
                    ? points
                    : []
            }
        });

        await uploadReport(result.result);

        $("description").value = "";

        if (finishedMode === "report") {
            resetDrawing();
        }

        toast("通報成功，已同步至雲端");

    } catch (error) {

        toast(error.message, true);

    } finally {

        $("submit").disabled = !ready;
    }
};


// ================================
// 常用路線
// ================================

$("saveRoute").onclick = () => {

    if (finishedMode !== "route") {
        return;
    }

    try {

        const result = callPython({
            action: "add_route",
            data: {
                name: $("routeName").value,
                points
            }
        });

        applyState(result, true);

        $("routeName").value = "";

        resetDrawing();

        toast("常用路線已儲存");

        scheduleAnalysis();

    } catch (error) {

        toast(error.message);
    }
};


// ================================
// 通知與警告橫幅
// ================================

$("bell").onclick = () => {

    $("notificationPanel").hidden =
        !$("notificationPanel").hidden;
};

$("markRead").onclick = () => {

    if (!dispatch) return;

    applyState(callPython({
        action: "read_notifications"
    }));
};

$("closeNotifications").onclick = () => {

    $("notificationPanel").hidden = true;
};

function activeAffectedRoutes() {

    return state.routes.filter(route =>

        (state.routeStatus[route.id]?.affected || [])
            .length > 0
    );
}

function alertSignature() {

    return activeAffectedRoutes()
        .map(route =>
            route.id + ":" +
            state.routeStatus[route.id].affected
                .slice()
                .sort()
                .join(",")
        )
        .sort()
        .join("|");
}

$("dismissAlert").onclick = () => {

    dismissedAlert = alertSignature();

    $("alertBanner").hidden = true;
};

$("viewAlert").onclick = () => {

    $("analysisPanel").scrollIntoView({
        behavior: "smooth"
    });

    const route = activeAffectedRoutes().find(
        r => alternatives.get(r.id)?.status === "success"
    );

    if (route) {
        showAlternative(route.id);
    }
};

function renderAlert() {

    const affected = activeAffectedRoutes();

    const signature = alertSignature();

    if (
        !affected.length
        || dismissedAlert === signature
    ) {

        $("alertBanner").hidden = true;

        return;
    }

    const names = affected.map(
        route => route.name
    ).join("、");

    const ids = new Set(
        affected.flatMap(
            route =>
                state.routeStatus[route.id].affected
        )
    );

    const details = state.reports
        .filter(report => ids.has(report.id))
        .map(report =>
            `${report.road}－${report.type}`
        );

    $("alertMessage").textContent =
        `${names}受到路況影響，出發前請確認替代路線。`;

    $("alertDetails").textContent =
        [...new Set(details)].join("｜");

    $("alertBanner").hidden = false;
}

function renderNotifications() {

    const unread = state.summary.unread || 0;

    $("unread").textContent = unread;

    $("unread").hidden = unread === 0;

    $("bell").classList.toggle(
        "active", unread > 0
    );

    $("notificationList").innerHTML =
        state.notifications.length

            ? state.notifications.map(n => {

                const active = (
                    state.routeStatus[n.routeId]?.affected || []
                ).includes(n.reportId);

                return `
                    <div class="item ${n.read ? "" : "unread"}">

                        <strong>
                            ${escapeHTML(n.routeName)}
                        </strong>

                        <p>
                            ${escapeHTML(n.message)}
                        </p>

                        <div class="small">
                            ${escapeHTML(formatTime(n.time))}
                        </div>

                        <p class="${active ? "warning" : "good"}">
                            ${active
                                ? "目前仍受到通報影響"
                                : "此通報已不在目前異常清單"}
                        </p>

                        <button class="secondary full"
                            data-route="${escapeHTML(n.routeId)}">
                            查看常用路線
                        </button>

                    </div>
                `;

            }).join("")

            : '<p class="small">目前沒有路況通知</p>';
}


// ================================
// 地圖與資料呈現
// ================================

function render() {

    reportLayer.clearLayers();

    routeLayer.clearLayers();

    const affectedIds = new Set(
        Object.values(state.routeStatus)
            .flatMap(status => status.affected || [])
    );

    for (const report of state.reports) {

        if (!Array.isArray(report.points)) {
            continue;
        }

        if (affectedIds.has(report.id)) {

            L.polyline(report.points, {
                color: "#dc2626",
                weight: 17,
                opacity: 0.2,
                interactive: false
            }).addTo(reportLayer);
        }

        L.polyline(report.points, {
            color: COLORS[report.type] || "#64748b",
            weight: 7
        }).bindPopup(`
            <strong>${escapeHTML(report.road)}</strong><br>
            ${escapeHTML(report.type)}<br>
            ${escapeHTML(report.description)}
        `).addTo(reportLayer);
    }

    for (const route of state.routes) {

        L.polyline(route.points, {
            color: "#2563eb",
            weight: 4,
            opacity: 0.8,
            dashArray: "8 6"
        }).bindTooltip(
            escapeHTML(route.name)
        ).addTo(routeLayer);
    }

    $("stats").textContent =
        `目前共有 ${state.reports.length} 筆雲端通報`;

    $("list").innerHTML = state.reports.length

        ? state.reports.map(report => `

            <div class="item">

                <h3>${escapeHTML(report.road)}</h3>

                <strong style="color:${COLORS[report.type] || "#64748b"}">
                    ${escapeHTML(report.type)}
                </strong>

                <p>
                    ${escapeHTML(report.startNumber || "未確認")}
                    ～
                    ${escapeHTML(report.endNumber || "未確認")}
                </p>

                <p>${escapeHTML(report.description)}</p>

                <div class="small">
                    ${escapeHTML(formatTime(report.time))}
                </div>

                <div class="buttons">

                    <button class="secondary"
                        data-report="${escapeHTML(report.id)}">
                        地圖定位
                    </button>

                    ${report.uid === uid ? `
                        <button class="danger"
                            data-delete-report="${escapeHTML(report.id)}">
                            刪除
                        </button>
                    ` : ""}

                </div>

            </div>

        `).join("")

        : '<p class="small">目前沒有路況通報</p>';

    $("routes").innerHTML = state.routes.length

        ? state.routes.map(route => {

            const status =
                state.routeStatus[route.id] || {};

            const affected = status.affected || [];

            const alt = alternatives.get(route.id);

            return `

                <div class="route-card ${affected.length ? "affected" : "safe"}">

                    <h3>${escapeHTML(route.name)}</h3>

                    <div class="small">
                        路線長度約
                        ${((status.distance || 0) / 1000).toFixed(2)}
                        公里
                    </div>

                    <p class="${affected.length ? "warning" : "good"}">

                        ${affected.length
                            ? `受到 ${affected.length} 筆通報影響`
                            : "目前無異常通報"}

                    </p>

                    ${affected.length ? `

                        <p class="small">
                            ${escapeHTML(
                                alt?.status === "success"
                                    ? "已找到替代路線"
                                    : alt?.message || "等待路線分析"
                            )}
                        </p>

                        ${alt?.status === "success" ? `

                            <button class="full"
                                data-alternative="${escapeHTML(route.id)}">
                                查看替代路線
                            </button>

                        ` : ""}

                    ` : ""}

                    <div class="buttons">

                        <button class="secondary"
                            data-route="${escapeHTML(route.id)}">
                            查看
                        </button>

                        <button class="danger"
                            data-delete-route="${escapeHTML(route.id)}">
                            刪除
                        </button>

                    </div>

                </div>

            `;

        }).join("")

        : '<p class="small">尚未建立常用路線</p>';

    renderNotifications();

    renderAlert();

    renderAnalysis();
}


// ================================
// OSRM 路線查詢
// ================================

const ROUTING_SERVERS = [
    "https://router.project-osrm.org",
    "https://routing.openstreetmap.de/routed-car"
];

const routingCache = new Map();

async function requestRoutes(
    waypoints,
    alternative = true
) {

    const coordinates = waypoints.map(
        p => `${p[1].toFixed(6)},${p[0].toFixed(6)}`
    ).join(";");

    const key = coordinates + "|" + alternative;

    const cached = routingCache.get(key);

    if (
        cached
        && Date.now() - cached.time < 300000
    ) {
        return cached.routes;
    }

    let lastError;

    for (const server of ROUTING_SERVERS) {

        try {

            const url =
                `${server}/route/v1/driving/${coordinates}` +
                `?alternatives=${alternative ? "true" : "false"}` +
                "&overview=full&geometries=geojson";

            const response = await fetch(url, {
                signal: AbortSignal.timeout(12000)
            });

            if (!response.ok) {

                throw new Error(
                    `路線服務 HTTP ${response.status}`
                );
            }

            const data = await response.json();

            if (
                data.code !== "Ok"
                || !data.routes?.length
            ) {

                throw new Error(
                    data.message || "找不到道路路線"
                );
            }

            const routes = data.routes.map(route => ({
                points: route.geometry.coordinates.map(
                    p => [p[1], p[0]]
                ),
                duration: route.duration,
                distance: route.distance
            }));

            routingCache.set(key, {
                routes,
                time: Date.now()
            });

            return routes;

        } catch (error) {

            lastError = error;

            await delay(1200);
        }
    }

    throw new Error(
        "路線服務查詢失敗：" +
        (lastError?.message || "未知錯誤")
    );
}


// ================================
// 自動產生繞道點
// ================================

function createDetours(report) {

    const eventPoints = report.points || [];

    if (eventPoints.length < 2) {
        return [];
    }

    const first = eventPoints[0];

    const last = eventPoints[eventPoints.length - 1];

    const lat = (first[0] + last[0]) / 2;

    const lng = (first[1] + last[1]) / 2;

    const latScale = 111320;

    const lngScale =
        111320 * Math.cos(lat * Math.PI / 180);

    const dx = (last[1] - first[1]) * lngScale;

    const dy = (last[0] - first[0]) * latScale;

    const length = Math.hypot(dx, dy);

    let nx = 1;
    let ny = 0;

    if (length > 0) {

        nx = -dy / length;

        ny = dx / length;
    }

    const detours = [];

    for (const distance of [120, 250, 450]) {

        for (const side of [1, -1]) {

            detours.push([
                lat + side * ny * distance / latScale,
                lng + side * nx * distance / lngScale
            ]);
        }
    }

    return detours;
}

function chooseBest(candidates, baseline) {

    const result = callPython({
        action: "analyze",
        candidates,
        baseline
    });

    return result.result;
}

function sampleRoute(points, maxPoints = 8) {

    if (points.length <= maxPoints) {
        return points;
    }

    const sampled = [];

    for (let i = 0; i < maxPoints; i++) {

        const index = Math.round(
            i * (points.length - 1)
            / (maxPoints - 1)
        );

        sampled.push(points[index]);
    }

    return sampled;
}


// ================================
// 替代路線分析
// ================================

function scheduleAnalysis() {

    const version = ++analysisVersion;

    alternatives.clear();

    alternativeLayer.clearLayers();

    displayedAlternative = "";

    render();

    analysisQueue = analysisQueue
        .catch(() => {})
        .then(async () => {

            if (version !== analysisVersion) {
                return;
            }

            const affectedRoutes =
                activeAffectedRoutes();

            for (const route of affectedRoutes) {

                if (version !== analysisVersion) {
                    return;
                }

                await analyzeRoute(route, version);
            }
        });
}

async function analyzeRoute(route, version) {

    const affectedIds =
        state.routeStatus[route.id]?.affected || [];

    const blockedReports = state.reports.filter(
        report => affectedIds.includes(report.id)
    );

    if (!blockedReports.length) return;

    alternatives.set(route.id, {
        status: "loading",
        message: "正在取得道路路線……"
    });

    render();

    try {

        const candidates = [];

        const distance =
            state.routeStatus[route.id].distance || 0;

        let baseline =
            distance / (30000 / 3600);

        let baselineSource =
            "原路線以平均時速30公里粗估";

        // 嘗試取得原本常用路線的道路車程

        try {

            const original = await requestRoutes(
                sampleRoute(route.points),
                false
            );

            if (version !== analysisVersion) {
                return;
            }

            if (original.length) {

                baseline = original[0].duration;

                baselineSource =
                    "原路線依繪製路線的取樣點估算";
            }

        } catch {

            if (version !== analysisVersion) {
                return;
            }
        }

        await delay(1200);

        if (version !== analysisVersion) return;

        let successfulRequests = 0;

        let failedRequests = 0;

        // 第一階段：查詢一般候選路線

        try {

            const normal = await requestRoutes([
                route.start,
                route.end
            ]);

            if (version !== analysisVersion) {
                return;
            }

            candidates.push(...normal);

            successfulRequests++;

        } catch {

            failedRequests++;
        }

        if (version !== analysisVersion) return;

        let best = chooseBest(
            candidates,
            baseline
        );

        // 第二階段：沒有合適路線時，主動嘗試繞道

        if (!best || !best.similarTime) {

            const detours = blockedReports
                .flatMap(createDetours)
                .slice(0, 8);

            for (let i = 0; i < detours.length; i++) {

                if (version !== analysisVersion) {
                    return;
                }

                alternatives.set(route.id, {
                    status: "loading",
                    message:
                        `正在嘗試繞道路線 ${i + 1}/${detours.length}`
                });

                render();

                await delay(1200);

                if (version !== analysisVersion) {
                    return;
                }

                try {

                    const routes = await requestRoutes(
                        [
                            route.start,
                            detours[i],
                            route.end
                        ],
                        false
                    );

                    if (version !== analysisVersion) {
                        return;
                    }

                    candidates.push(...routes);

                    successfulRequests++;

                } catch {

                    failedRequests++;
                }

                if (version !== analysisVersion) {
                    return;
                }

                best = chooseBest(
                    candidates,
                    baseline
                );

                // 找到車程相近的安全候選路線
                // 即停止額外查詢

                if (best?.similarTime) {
                    break;
                }
            }
        }

        if (version !== analysisVersion) return;

        if (best) {

            alternatives.set(route.id, {
                status: "success",
                route: best,
                baseline,
                baselineSource,
                message: "已找到避開現有通報的路線"
            });

            if (!displayedAlternative) {

                showAlternative(
                    route.id,
                    false
                );
            }

        } else {

            let message;

            if (!successfulRequests) {

                message =
                    "路線服務目前無法連線，請稍後重新分析。";

            } else {

                message =
                    `已檢查 ${candidates.length} 條候選路線，` +
                    "目前沒有可確認避開所有異常通報的方案。";

                if (failedRequests) {

                    message +=
                        `另有 ${failedRequests} 次查詢失敗。`;
                }
            }

            alternatives.set(route.id, {
                status: "empty",
                message
            });
        }

    } catch (error) {

        if (version !== analysisVersion) return;

        alternatives.set(route.id, {
            status: "error",
            message: error.message
        });
    }

    render();
}


// ================================
// 替代路線顯示
// ================================

function showAlternative(id, zoom = true) {

    const alternative = alternatives.get(id);

    if (alternative?.status !== "success") {

        toast("目前尚無可顯示的替代路線");

        return;
    }

    displayedAlternative = id;

    alternativeLayer.clearLayers();

    const line = L.polyline(
        alternative.route.points,
        {
            color: "#16a34a",
            weight: 7,
            opacity: 0.95
        }
    ).bindTooltip(
        "推薦替代路線"
    ).addTo(alternativeLayer);

    if (zoom) {

        map.fitBounds(line.getBounds(), {
            padding: [30, 30]
        });
    }

    renderAnalysis();
}

function renderAnalysis() {

    const affected = activeAffectedRoutes();

    if (!affected.length) {

        $("analysis").innerHTML =
            '<p class="small">目前沒有受到通報影響的常用路線。</p>';

        return;
    }

    $("analysis").innerHTML = affected.map(route => {

        const alt = alternatives.get(route.id);

        if (!alt || alt.status === "loading") {

            return `

                <div class="analysis-card">

                    <h3>${escapeHTML(route.name)}</h3>

                    <p>
                        ${escapeHTML(
                            alt?.message || "等待路線分析"
                        )}
                    </p>

                    <div class="progress">
                        <span></span>
                    </div>

                    <p class="small">
                        系統正在尋找可避開異常路段的道路。
                    </p>

                </div>

            `;
        }

        if (alt.status !== "success") {

            return `

                <div class="analysis-card failed">

                    <h3>${escapeHTML(route.name)}</h3>

                    <p class="warning">
                        尚未找到合適替代路線
                    </p>

                    <p class="small">
                        ${escapeHTML(alt.message)}
                    </p>

                </div>

            `;
        }

        const oldTime = Math.max(
            1,
            Math.round(alt.baseline / 60)
        );

        const newTime = Math.max(
            1,
            Math.round(alt.route.duration / 60)
        );

        const difference = newTime - oldTime;

        return `

            <div class="analysis-card success">

                <h3>${escapeHTML(route.name)}</h3>

                <p class="good">
                    已找到推薦替代路線
                </p>

                <div class="analysis-grid">

                    <div class="metric">

                        <span class="small">
                            原路線預估
                        </span>

                        <strong>${oldTime} 分鐘</strong>

                    </div>

                    <div class="metric">

                        <span class="small">
                            替代路線預估
                        </span>

                        <strong class="good">
                            ${newTime} 分鐘
                        </strong>

                    </div>

                    <div class="metric">

                        <span class="small">
                            預估時間差
                        </span>

                        <strong>
                            ${difference > 0 ? "+" : ""}
                            ${difference} 分鐘
                        </strong>

                    </div>

                    <div class="metric">

                        <span class="small">
                            替代路線距離
                        </span>

                        <strong>
                            ${(alt.route.distance / 1000).toFixed(2)}
                            km
                        </strong>

                    </div>

                </div>

                <p>
                    ${alt.route.similarTime
                        ? "符合車程相近的推薦條件。"
                        : "替代路線可能較久，但未經過已知異常區域。"}
                </p>

                <button class="full"
                    data-alternative="${escapeHTML(route.id)}">

                    ${displayedAlternative === route.id
                        ? "定位綠色替代路線"
                        : "顯示替代路線"}

                </button>

                <p class="small">
                    ${escapeHTML(alt.baselineSource)}。
                    已檢查 ${alt.route.checkedCandidates} 條候選路線。
                    車程為道路模型估算，非即時交通速度。
                </p>

            </div>

        `;

    }).join("");
}

$("retryAnalysis").onclick = () => {

    if (!ready) return;

    if (!activeAffectedRoutes().length) {

        toast("目前沒有需要重新分析的路線");

        return;
    }

    scheduleAnalysis();

    toast("已重新開始路線分析");
};


// ================================
// 清單按鈕
// ================================

document.addEventListener("click", async event => {

    const button = event.target.closest("button");

    if (!button) return;

    const data = button.dataset;

    if (data.route) {

        const route = state.routes.find(
            r => r.id === data.route
        );

        if (route) {

            map.fitBounds(
                L.latLngBounds(route.points),
                { padding: [30, 30] }
            );

            $("notificationPanel").hidden = true;

            $("mapPanel").scrollIntoView({
                behavior: "smooth"
            });
        }
    }

    if (data.report) {

        const report = state.reports.find(
            r => r.id === data.report
        );

        if (report) {

            map.fitBounds(
                L.latLngBounds(report.points),
                { padding: [30, 30] }
            );

            $("mapPanel").scrollIntoView({
                behavior: "smooth"
            });
        }
    }

    if (data.deleteRoute) {

        if (!confirm("確定刪除此常用路線？")) {
            return;
        }

        try {

            applyState(callPython({
                action: "delete_route",
                id: data.deleteRoute
            }));

            scheduleAnalysis();

        } catch (error) {

            toast(error.message);
        }
    }

    if (data.deleteReport) {

        if (!confirm("確定刪除此路況通報？")) {
            return;
        }

        try {

            await deleteCloudReport(
                data.deleteReport
            );

            toast("通報已刪除");

        } catch (error) {

            toast(error.message, true);
        }
    }

    if (data.alternative) {

        showAlternative(data.alternative);

        $("mapPanel").scrollIntoView({
            behavior: "smooth"
        });
    }
});


// ================================
// 初始化 Python 與 Firebase
// ================================

async function initialize() {

    try {

        $("status").textContent =
            "正在載入 Python……";

        const py = await Promise.race([

            loadPyodide(),

            new Promise((resolve, reject) => {

                setTimeout(() => {

                    reject(new Error(
                        "Python 載入逾時，請重新整理"
                    ));

                }, 60000);
            })
        ]);

        for (const filename of [
            "database.py",
            "U1358020.py",
            "U1358025.py",
            "main.py"
        ]) {

            const response = await fetch(
                `./${filename}?v=61`,
                {
                    cache: "no-store",
                    signal: AbortSignal.timeout(15000)
                }
            );

            if (!response.ok) {

                throw new Error(
                    `無法載入 ${filename}`
                );
            }

            py.FS.writeFile(
                filename,
                await response.text()
            );
        }

        py.runPython(`
import sys
sys.path.insert(0, ".")
import main
        `);

        dispatch = py.runPython("main.dispatch");

        try {

            const response = await fetch(
                "./addresses.json?v=61",
                {
                    signal: AbortSignal.timeout(10000)
                }
            );

            if (response.ok) {

                addresses = await response.json();
            }

        } catch {

            addresses = {};
        }

        applyState(callPython({
            action: "init",
            data: {
                ...savedData(),
                reports: []
            },
            addresses
        }));

        updateAddresses();

        $("status").textContent =
            "Python 已啟動，正在連接 Firebase……";

        uid = await connectFirebase(

            reports => {

                try {

                    applyState(callPython({
                        action: "sync",
                        reports
                    }), true);

                    scheduleAnalysis();

                    $("status").textContent =
                        "Python 運作中｜Firebase 路況同步已連線";

                } catch (error) {

                    toast(error.message, true);
                }
            },

            error => {

                $("status").textContent =
                    `Firebase 同步失敗：${error.message}`;
            }
        );

        ready = true;

        $("submit").disabled = false;
        $("draw").disabled = false;
        $("drawRoute").disabled = false;

        updateDrawingButtons();

        render();

    } catch (error) {

        $("status").textContent =
            `初始化失敗：${error.message}`;

        console.error(error);
    }
}

initialize();
