
// 苗栗路況通 6.2

import {
    connectFirebase,
    uploadReport,
    deleteCloudReport
} from "./firebase.js?v=62";

import {
    getRoadNames,
    getHouseNumbers,
    nearestAddress,
    detectRoad,
    reverseRoad,
    distance
} from "./address-tools.js?v=62";

import {
    requestRoutes,
    sampleRoute,
    createDetours,
    uniqueRoutes,
    delay
} from "./routing.js?v=62";


const $ = id => document.getElementById(id);

const STORAGE = "miaoliPersonalV6";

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

let drawing = false;
let drawMode = "";
let drawMethod = "free";
let finishedMode = "";
let points = [];
let pointerId = null;
let drawingVersion = 0;
let identifying = false;
let submitting = false;
let strokes = [];

let analysisVersion = 0;
let analysisQueue = Promise.resolve();

let dismissedAlert = "";
let displayedAlternative = "";

const alternatives = new Map();


// ================================
// 地圖初始化
// ================================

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

function esc(value) {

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

    toast.timer = setTimeout(
        () => $("toast").hidden = true,
        urgent ? 10000 : 5000
    );
}


function callPython(request) {

    if (!dispatch) {
        throw new Error("Python 尚未初始化");
    }

    const result = JSON.parse(
        dispatch(JSON.stringify(request))
    );

    if (!result.ok) {
        throw new Error(result.error);
    }

    return result;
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


function applyState(result, notify = false) {

    const previous = new Set(
        state.notifications.map(n => n.id)
    );

    state = result;

    savePersonal();

    const fresh = state.notifications.filter(
        n => !previous.has(n.id)
    );

    if (notify && fresh.length) {

        dismissedAlert = "";

        $("bell").classList.remove("ringing");

        void $("bell").offsetWidth;

        $("bell").classList.add("ringing");

        toast(
            fresh.length === 1
                ? fresh[0].message
                : `收到 ${fresh.length} 則路況警告`,
            true
        );
    }

    render();
}


function formatTime(value) {

    return new Date(value).toLocaleString("zh-TW");
}


function minutes(seconds) {

    return Math.max(
        1, Math.round(seconds / 60)
    );
}


// ================================
// 道路及門牌資料庫
// ================================

function loadRoadOptions() {

    const names = getRoadNames(addresses);

    $("roadOptions").replaceChildren(
        ...names.map(
            name => new Option(name, name)
        )
    );

    const count = names.reduce(
        (total, road) =>
            total + Object.keys(addresses[road]).length,
        0
    );

    $("databaseInfo").textContent =
        `已載入 ${names.length} 個道路／地區分類，`
        + `${count.toLocaleString()} 筆門牌資料。`;
}


function updateAddresses(clear = true) {

    const road = $("road").value.trim();

    const numbers = getHouseNumbers(
        addresses, road
    );

    $("houseOptions").replaceChildren(
        ...numbers.map(
            number => new Option(number, number)
        )
    );

    if (clear) {

        $("start").value = "";
        $("end").value = "";
    }

    $("hint").textContent = numbers.length
        ? `此道路共有 ${numbers.length} 筆門牌，可輸入號碼搜尋。`
        : "此道路沒有門牌資料，請直接繪製異常路段。";
}


$("road").addEventListener(
    "input", () => updateAddresses()
);


// ================================
// 繪製功能
// ================================

function updateButtons() {

    $("finish").disabled =
        !drawing || points.length < 2;

    $("undo").disabled =
        !drawing || !points.length;

    $("cancel").disabled =
        !drawing && !finishedMode;

    $("saveRoute").disabled =
        !ready || finishedMode !== "route";

    $("submit").disabled =
        !ready || identifying || submitting || drawing;

    $("pointMode").classList.toggle(
        "selected", drawMethod === "point"
    );

    $("freeMode").classList.toggle(
        "selected", drawMethod === "free"
    );

    $("draw").classList.toggle(
        "selected", drawMode === "report"
    );

    $("drawRoute").classList.toggle(
        "selected", drawMode === "route"
    );
}


function restoreMap() {

    const id = pointerId;

    pointerId = null;

    if (
        id !== null
        && mapElement.hasPointerCapture(id)
    ) {
        mapElement.releasePointerCapture(id);
    }

    map.dragging.enable();
    map.doubleClickZoom.enable();
    map.touchZoom?.enable();

    mapElement.classList.remove(
        "drawing", "free"
    );
}


function resetDrawing() {

    drawingVersion++;

    identifying = false;
    drawing = false;
    drawMode = "";
    finishedMode = "";

    points = [];
    strokes = [];

    drawLayer.clearLayers();

    restoreMap();

    $("drawHint").textContent =
        "請選擇繪製用途及方式";

    $("finish").textContent =
        "完成繪製";

    updateButtons();
}


function configureDrawing() {

    restoreMap();

    if (!drawing) return;

    map.doubleClickZoom.disable();

    mapElement.classList.add("drawing");

    if (drawMethod === "free") {

        map.dragging.disable();
        map.touchZoom?.disable();

        mapElement.classList.add("free");

        $("drawHint").textContent =
            "按住滑鼠左鍵或手指沿道路畫線，完成後按上方按鈕。";

    } else {

        $("drawHint").textContent =
            "沿道路逐點點擊，至少選擇兩個位置。";
    }
}


function startDrawing(mode) {

    if (!ready || submitting) return;

    resetDrawing();

    drawing = true;
    drawMode = mode;

    if (mode === "report") {

        $("start").value = "";
        $("end").value = "";

        $("finish").textContent =
            "完成並辨識道路";

    } else {

        $("finish").textContent =
            "完成常用路線";
    }

    configureDrawing();

    updateButtons();
}


function redrawDraft() {

    drawLayer.clearLayers();

    if (points.length) {

        const color = drawMode === "route"
            ? "#2563eb"
            : "#eab308";

        L.polyline(points, {
            color,
            weight: 6,
            interactive: false
        }).addTo(drawLayer);

        L.circleMarker(points[0], {
            radius: 5,
            color,
            fillOpacity: 1,
            interactive: false
        }).addTo(drawLayer);

        if (points.length > 1) {

            L.circleMarker(points.at(-1), {
                radius: 5,
                color,
                fillOpacity: 1,
                interactive: false
            }).addTo(drawLayer);
        }
    }

    updateButtons();
}


function addPoint(point, minimum = 2) {

    if (points.length >= 2000) {

        $("drawHint").textContent =
            "已達繪製點數上限";

        return;
    }

    if (
        points.length
        && distance(points.at(-1), point) < minimum
    ) {
        return;
    }

    points.push(point);

    redrawDraft();
}


map.on("click", event => {

    if (!drawing || drawMethod !== "point") {
        return;
    }

    strokes.push(points.length);

    addPoint([
        event.latlng.lat,
        event.latlng.lng
    ]);
});


function pointerPoint(event) {

    const p = map.mouseEventToLatLng(event);

    return [p.lat, p.lng];
}


mapElement.addEventListener(
    "pointerdown",

    event => {

        if (
            !drawing
            || drawMethod !== "free"
            || event.button !== 0
            || pointerId !== null
            || event.target.closest(".leaflet-control")
        ) {
            return;
        }

        event.preventDefault();

        const point = pointerPoint(event);

        if (
            points.length
            && distance(points.at(-1), point) > 25
        ) {

            toast("請從上一段線條的終點繼續畫");

            return;
        }

        strokes.push(points.length);

        pointerId = event.pointerId;

        mapElement.setPointerCapture(pointerId);

        addPoint(point);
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

        addPoint(pointerPoint(event), 4);
    },

    { passive: false }
);


function stopPointer(event) {

    if (event.pointerId !== pointerId) {
        return;
    }

    if (event.type === "pointerup") {
        addPoint(pointerPoint(event));
    }

    const id = pointerId;

    pointerId = null;

    if (mapElement.hasPointerCapture(id)) {
        mapElement.releasePointerCapture(id);
    }
}


mapElement.addEventListener(
    "pointerup", stopPointer
);

mapElement.addEventListener(
    "pointercancel", stopPointer
);

mapElement.addEventListener(
    "lostpointercapture",
    () => pointerId = null
);


$("draw").onclick =
    () => startDrawing("report");

$("drawRoute").onclick =
    () => startDrawing("route");


$("pointMode").onclick = () => {

    drawMethod = "point";

    configureDrawing();

    updateButtons();
};


$("freeMode").onclick = () => {

    drawMethod = "free";

    configureDrawing();

    updateButtons();
};


$("undo").onclick = () => {

    if (!drawing) return;

    const last = strokes.pop();

    if (last !== undefined) {

        points = points.slice(0, last);

    } else {

        points.pop();
    }

    redrawDraft();
};


$("cancel").onclick = resetDrawing;


$("reset").onclick = () => {

    map.setView([24.55, 120.818], 15);
};


$("finish").onclick = async () => {

    if (!drawing || points.length < 2) {
        return;
    }

    drawing = false;

    finishedMode = drawMode;

    restoreMap();

    updateButtons();

    if (finishedMode === "report") {

        await identifyRoad();

    } else {

        $("drawHint").textContent =
            "常用路線繪製完成，請輸入名稱並儲存。";

        $("routeName").focus();
    }
};


// ================================
// 自動辨識道路
// ================================

async function identifyRoad() {

    const version = drawingVersion;

    identifying = true;

    updateButtons();

    $("drawHint").textContent =
        "正在比對苗栗市門牌資料庫……";

    try {

        let result = detectRoad(addresses, points);

        // 優先嘗試取得實際道路名稱

        try {

            const index = Math.floor(
                (points.length - 1) / 2
            );

            const a = points[index];

            const b = points[
                Math.min(index + 1, points.length - 1)
            ];

            const middle = [
                (a[0] + b[0]) / 2,
                (a[1] + b[1]) / 2
            ];

            const actual = await reverseRoad(middle);

            if (version !== drawingVersion) return;

            if (actual.road) {

                const road = actual.road;

                result = {
                    road,
                    startNumber: nearestAddress(
                        addresses,
                        points[0],
                        road
                    )?.number || "",
                    endNumber: nearestAddress(
                        addresses,
                        points.at(-1),
                        road
                    )?.number || ""
                };
            }

        } catch {

            // 外部服務失敗時保留本地辨識結果
        }

        if (version !== drawingVersion) return;

        if (!result) {

            $("drawHint").textContent =
                "無法辨識道路，請手動輸入道路名稱。";

            return;
        }

        $("road").value = result.road;

        updateAddresses();

        $("start").value = result.startNumber;
        $("end").value = result.endNumber;

        $("drawHint").textContent =
            `推估道路：${result.road}。`
            + "請確認道路及附近門牌後送出通報。";

    } finally {

        if (version === drawingVersion) {

            identifying = false;

            updateButtons();
        }
    }
}


// ================================
// 路況通報
// ================================

$("form").onsubmit = async event => {

    event.preventDefault();

    if (
        !ready || drawing
        || identifying || submitting
    ) {
        return;
    }

    submitting = true;

    updateButtons();

    try {

        const result = callPython({
            action: "submit",
            data: {
                road: $("road").value.trim(),
                startNumber: $("start").value.trim(),
                endNumber: $("end").value.trim(),
                type: $("type").value,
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

        toast("通報成功，已同步至 Firebase");

    } catch (error) {

        // 回復 Python 內的暫存通報資料

        try {

            applyState(callPython({
                action: "sync",
                reports: state.reports
            }));

        } catch {}

        toast(error.message, true);

    } finally {

        submitting = false;

        updateButtons();
    }
};


// ================================
// 常用路線
// ================================

$("saveRoute").onclick = () => {

    if (finishedMode !== "route") return;

    try {

        applyState(callPython({
            action: "add_route",
            data: {
                name: $("routeName").value,
                points
            }
        }), true);

        $("routeName").value = "";

        resetDrawing();

        toast("常用路線已儲存");

        scheduleAnalysis();

    } catch (error) {

        toast(error.message);
    }
};


function affectedRoutes() {

    return state.routes.filter(route =>
        (state.routeStatus[route.id]?.affected || [])
            .length > 0
    );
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

            if (version !== analysisVersion) return;

            for (const route of affectedRoutes()) {

                if (version !== analysisVersion) {
                    return;
                }

                await analyzeRoute(route, version);
            }
        });
}


async function analyzeRoute(route, version) {

    const ids =
        state.routeStatus[route.id]?.affected || [];

    const blocked = state.reports.filter(
        report => ids.includes(report.id)
    );

    if (!blocked.length) return;

    alternatives.set(route.id, {
        status: "loading",
        message: "正在取得原路線車程……"
    });

    render();

    let candidates = [];

    let baseline =
        (state.routeStatus[route.id]?.distance || 0)
        / (30000 / 3600);

    let baselineSource =
        "原路線以平均時速30公里粗估";

    let original = route.points;

    let successful = 0;
    let failed = 0;

    try {

        try {

            const routes = await requestRoutes(
                sampleRoute(route.points),
                false
            );

            if (version !== analysisVersion) return;

            if (routes.length) {

                baseline = routes[0].duration;
                original = routes[0].points;

                baselineSource =
                    "原路線依道路模型估算";
            }

        } catch {}

        if (version !== analysisVersion) return;

        await delay(1200);

        try {

            const normal = await requestRoutes([
                route.start || route.points[0],
                route.end || route.points.at(-1)
            ]);

            candidates.push(...normal);

            successful++;

        } catch {

            failed++;
        }

        if (version !== analysisVersion) return;

        const choose = () => callPython({
            action: "analyze",
            candidates: uniqueRoutes(candidates),
            baseline,
            original
        }).result;

        let best = choose();

        if (
            !best
            || !best.fullyAvoided
            || !best.similarTime
        ) {

            const detours = blocked
                .flatMap(createDetours)
                .slice(0, 8);

            for (let i = 0; i < detours.length; i++) {

                if (version !== analysisVersion) {
                    return;
                }

                alternatives.set(route.id, {
                    status: "loading",
                    message:
                        `正在搜尋繞道路線 ${i + 1}/${detours.length}`
                });

                render();

                await delay(1200);

                if (version !== analysisVersion) {
                    return;
                }

                try {

                    const routes = await requestRoutes([
                        route.start || route.points[0],
                        detours[i],
                        route.end || route.points.at(-1)
                    ], false);

                    candidates.push(...routes);

                    successful++;

                } catch {

                    failed++;
                }

                if (version !== analysisVersion) {
                    return;
                }

                best = choose();

                if (
                    best?.fullyAvoided
                    && best?.similarTime
                ) {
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
                baselineSource
            });

            if (!displayedAlternative) {
                showAlternative(route.id, false);
            }

        } else {

            alternatives.set(route.id, {
                status: "failed",

                message: successful
                    ? `已檢查 ${uniqueRoutes(candidates).length} 條不同候選路線，`
                        + "沒有找到與原路線不同且未經過封閉道路的方案。"
                        + `另有 ${failed} 次查詢失敗。`
                    : "道路服務無法連線，請稍後重新分析。"
            });
        }

    } catch (error) {

        if (version !== analysisVersion) return;

        alternatives.set(route.id, {
            status: "failed",
            message: error.message
        });
    }

    render();
}


function showAlternative(id, zoom = true) {

    const alt = alternatives.get(id);

    if (alt?.status !== "success") return;

    displayedAlternative = id;

    alternativeLayer.clearLayers();

    const line = L.polyline(
        alt.route.points,
        {
            color: alt.route.fullyAvoided
                ? "#16a34a"
                : "#ea580c",
            weight: 7,
            opacity: .95
        }
    ).bindTooltip(
        alt.route.fullyAvoided
            ? "避開異常的替代路線"
            : "仍受部分路況影響的備用路線"
    ).addTo(alternativeLayer);

    if (zoom) {

        map.fitBounds(line.getBounds(), {
            padding: [30, 30]
        });
    }
}


$("retryAnalysis").onclick = () => {

    if (!ready) return;

    if (!affectedRoutes().length) {

        toast("目前沒有受影響的常用路線");

        return;
    }

    scheduleAnalysis();
};


// ================================
// 通知功能
// ================================

$("bell").onclick = () => {

    $("notificationPanel").hidden =
        !$("notificationPanel").hidden;
};


$("closeNotifications").onclick = () => {

    $("notificationPanel").hidden = true;
};


$("markRead").onclick = () => {

    if (!ready) return;

    applyState(callPython({
        action: "read_notifications"
    }));
};


function alertSignature() {

    return affectedRoutes().map(route =>
        route.id + ":" +
        state.routeStatus[route.id].affected
            .slice().sort().join(",")
    ).sort().join("|");
}


$("dismissAlert").onclick = () => {

    dismissedAlert = alertSignature();

    $("alertBanner").hidden = true;
};


$("viewAlert").onclick = () => {

    $("analysisPanel").scrollIntoView({
        behavior: "smooth"
    });
};


function renderNotifications() {

    const unread = state.summary.unread || 0;

    $("unread").textContent = unread;
    $("unread").hidden = unread === 0;

    $("bell").classList.toggle(
        "active", unread > 0
    );

    $("notificationList").innerHTML =
        state.notifications.length

        ? state.notifications.map(n => `

            <div class="item ${n.read ? "" : "unread"}">

                <strong>${esc(n.routeName)}</strong>

                <p>${esc(n.message)}</p>

                <p class="small">
                    ${esc(formatTime(n.time))}
                </p>

                <p class="small">
                    ${
                        (state.routeStatus[n.routeId]?.affected || [])
                            .includes(n.reportId)
                            ? "目前仍受影響"
                            : "目前已無此異常通報"
                    }
                </p>

                <button class="secondary"
                    data-route="${esc(n.routeId)}">

                    查看常用路線

                </button>

            </div>

        `).join("")

        : '<p class="small">目前沒有通知</p>';

    const affected = affectedRoutes();

    if (
        !affected.length
        || dismissedAlert === alertSignature()
    ) {

        $("alertBanner").hidden = true;

        return;
    }

    $("alertBanner").hidden = false;

    $("alertMessage").textContent =
        affected.map(r => r.name).join("、")
        + "受到異常路況影響！";

    const ids = new Set(
        affected.flatMap(
            r => state.routeStatus[r.id].affected
        )
    );

    $("alertDetails").textContent =
        state.reports
            .filter(r => ids.has(r.id))
            .map(r => `${r.road}－${r.type}`)
            .join("｜");
}


// ================================
// 替代路線結果呈現
// ================================

function renderAnalysis() {

    const routes = affectedRoutes();

    if (!routes.length) {

        $("analysis").innerHTML =
            '<p class="small">目前沒有受到影響的常用路線。</p>';

        return;
    }

    $("analysis").innerHTML = routes.map(route => {

        const alt = alternatives.get(route.id);

        if (!alt || alt.status === "loading") {

            return `

                <div class="analysis-card">

                    <h3>${esc(route.name)}</h3>

                    <p>${esc(
                        alt?.message || "等待分析……"
                    )}</p>

                    <div class="progress">
                        <span></span>
                    </div>

                </div>

            `;
        }

        if (alt.status !== "success") {

            return `

                <div class="analysis-card failed">

                    <h3>${esc(route.name)}</h3>

                    <p class="warning">
                        尚未找到合適替代路線
                    </p>

                    <p class="small">
                        ${esc(alt.message)}
                    </p>

                </div>

            `;
        }

        const r = alt.route;

        const oldTime = minutes(alt.baseline);
        const newTime = minutes(r.duration);

        const difference = newTime - oldTime;

        return `

            <div class="analysis-card ${
                r.fullyAvoided ? "" : "partial"
            }">

                <h3>${esc(route.name)}</h3>

                <p class="${
                    r.fullyAvoided ? "good" : "orange"
                }">

                    ${
                        r.fullyAvoided
                            ? "已找到避開異常的替代路線"
                            : "備用路線仍可能受到部分路況影響"
                    }

                </p>

                <div class="analysis-grid">

                    <div class="metric">
                        <span class="small">原路線</span>
                        <strong>${oldTime} 分鐘</strong>
                    </div>

                    <div class="metric">
                        <span class="small">備用路線</span>
                        <strong>${newTime} 分鐘</strong>
                    </div>

                    <div class="metric">
                        <span class="small">時間差</span>
                        <strong>
                            ${difference > 0 ? "+" : ""}
                            ${difference} 分鐘
                        </strong>
                    </div>

                    <div class="metric">
                        <span class="small">距離</span>
                        <strong>
                            ${(r.distance / 1000).toFixed(2)} km
                        </strong>
                    </div>

                </div>

                ${
                    r.fullyAvoided
                        ? ""
                        : `<p class="orange">
                            仍可能經過：
                            ${esc(
                                r.affected.map(
                                    a => `${a.road} ${a.type}`
                                ).join("、")
                            )}
                        </p>`
                }

                <p class="small">

                    ${esc(alt.baselineSource)}。

                    ${
                        r.similarTime
                            ? "符合車程相近條件。"
                            : "車程可能較原路線長。"
                    }

                    已檢查 ${r.checkedCandidates} 條候選路線。

                    模擬延遲：
                    ${Math.round(r.estimatedDelay / 60)} 分鐘。

                </p>

                <button class="full"
                    data-alternative="${esc(route.id)}">

                    顯示備用路線

                </button>

            </div>

        `;

    }).join("");
}


// ================================
// 地圖及清單
// ================================

function render() {

    reportLayer.clearLayers();
    routeLayer.clearLayers();

    for (const report of state.reports) {

        if (!report.points?.length) continue;

        L.polyline(report.points, {
            color: COLORS[report.type] || "#64748b",
            weight: 7
        }).bindPopup(`

            <strong>${esc(report.road)}</strong><br>
            ${esc(report.type)}<br>
            ${esc(report.description)}

        `).addTo(reportLayer);
    }

    for (const route of state.routes) {

        if (!route.points?.length) continue;

        L.polyline(route.points, {
            color: "#2563eb",
            weight: 4,
            dashArray: "8 6"
        }).bindTooltip(
            esc(route.name)
        ).addTo(routeLayer);
    }

    $("stats").textContent =
        `目前共有 ${state.reports.length} 筆雲端通報`;

    $("list").innerHTML = state.reports.length

        ? state.reports.map(report => `

            <div class="item">

                <h3>${esc(report.road)}</h3>

                <strong style="color:${
                    COLORS[report.type] || "#64748b"
                }">

                    ${esc(report.type)}

                </strong>

                <p>
                    ${esc(report.startNumber || "未確認")}
                    ～
                    ${esc(report.endNumber || "未確認")}
                </p>

                <p>${esc(report.description)}</p>

                <p class="small">
                    ${esc(formatTime(report.time))}
                </p>

                <div class="buttons">

                    <button class="secondary"
                        data-report="${esc(report.id)}">
                        地圖定位
                    </button>

                    ${
                        report.uid === uid
                        ? `<button class="danger"
                            data-delete-report="${esc(report.id)}">
                            刪除
                        </button>`
                        : ""
                    }

                </div>

            </div>

        `).join("")

        : '<p class="small">目前沒有路況通報</p>';

    $("routes").innerHTML = state.routes.length

        ? state.routes.map(route => {

            const status =
                state.routeStatus[route.id] || {};

            const affected = status.affected || [];

            return `

                <div class="route-card ${
                    affected.length ? "affected" : ""
                }">

                    <h3>${esc(route.name)}</h3>

                    <p class="small">
                        約 ${((status.distance || 0) / 1000).toFixed(2)}
                        公里
                    </p>

                    <p class="${
                        affected.length ? "warning" : "good"
                    }">

                        ${
                            affected.length
                                ? `受到 ${affected.length} 筆通報影響`
                                : "目前無異常通報"
                        }

                    </p>

                    <div class="buttons">

                        <button class="secondary"
                            data-route="${esc(route.id)}">
                            查看
                        </button>

                        <button class="danger"
                            data-delete-route="${esc(route.id)}">
                            刪除
                        </button>

                    </div>

                    ${
                        alternatives.get(route.id)?.status === "success"

                        ? `<button class="full"
                            data-alternative="${esc(route.id)}">
                            查看備用路線
                        </button>`

                        : ""
                    }

                </div>

            `;

        }).join("")

        : '<p class="small">尚未建立常用路線</p>';

    renderNotifications();

    renderAnalysis();
}


// ================================
// 清單按鈕操作
// ================================

document.addEventListener(
    "click",

    async event => {

        const button = event.target.closest("button");

        if (!button) return;

        const data = button.dataset;

        try {

            if (data.route || data.report) {

                const item = data.route
                    ? state.routes.find(
                        r => r.id === data.route
                    )
                    : state.reports.find(
                        r => r.id === data.report
                    );

                if (item?.points?.length) {

                    map.fitBounds(
                        L.latLngBounds(item.points),
                        { padding: [30, 30] }
                    );

                    $("notificationPanel").hidden = true;

                    $("mapPanel").scrollIntoView({
                        behavior: "smooth"
                    });
                }
            }

            if (data.deleteRoute) {

                if (!confirm("確定刪除此常用路線？")) {
                    return;
                }

                applyState(callPython({
                    action: "delete_route",
                    id: data.deleteRoute
                }));

                scheduleAnalysis();
            }

            if (data.deleteReport) {

                if (!confirm("確定刪除此通報？")) {
                    return;
                }

                await deleteCloudReport(
                    data.deleteReport
                );

                toast("通報已刪除");
            }

            if (data.alternative) {

                showAlternative(data.alternative);

                $("mapPanel").scrollIntoView({
                    behavior: "smooth"
                });
            }

        } catch (error) {

            toast(error.message, true);
        }
    }
);


// ================================
// 初始化 Python、門牌及 Firebase
// ================================

async function initialize() {

    try {

        $("status").textContent =
            "正在載入苗栗市門牌資料庫……";

        const addressResponse = await fetch(
            "./addresses.json?v=62",
            {
                cache: "no-store",
                signal: AbortSignal.timeout(20000)
            }
        );

        if (!addressResponse.ok) {
            throw new Error("無法載入 addresses.json");
        }

        addresses = await addressResponse.json();

        if (
            !addresses
            || Array.isArray(addresses)
            || !Object.keys(addresses).length
        ) {
            throw new Error("門牌資料庫為空或格式錯誤");
        }

        loadRoadOptions();

        updateAddresses();

        $("status").textContent =
            "正在載入 Python……";

        const py = await Promise.race([

            loadPyodide(),

            new Promise((resolve, reject) => {

                setTimeout(
                    () => reject(
                        new Error("Python 載入逾時")
                    ),
                    60000
                );
            })
        ]);

        for (const filename of [
            "database.py",
            "U1358020.py",
            "U1358025.py",
            "main.py"
        ]) {

            const response = await fetch(
                `./${filename}?v=62`,
                {
                    cache: "no-store",
                    signal: AbortSignal.timeout(15000)
                }
            );

            if (!response.ok) {
                throw new Error(`無法載入 ${filename}`);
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

        applyState(callPython({
            action: "init",
            data: {
                ...savedData(),
                reports: []
            },
            addresses
        }));

        $("status").textContent =
            "Python 已啟動，正在連接 Firebase……";

        uid = await connectFirebase(

            reports => {

                try {

                    applyState(callPython({
                        action: "sync",
                        reports
                    }), true);

                    ready = true;

                    $("draw").disabled = false;
                    $("drawRoute").disabled = false;

                    updateButtons();

                    $("status").textContent =
                        "Python 運作中｜門牌資料已載入｜Firebase 即時同步已連線";

                    scheduleAnalysis();

                } catch (error) {

                    $("status").textContent =
                        `資料同步失敗：${error.message}`;
                }
            },

            error => {

                ready = false;

                $("draw").disabled = true;
                $("drawRoute").disabled = true;

                updateButtons();

                $("status").textContent =
                    `Firebase 同步失敗：${error.message}`;
            }
        );

        render();

    } catch (error) {

        $("status").textContent =
            `初始化失敗：${error.message}`;

        console.error(error);
    }
}

initialize();
