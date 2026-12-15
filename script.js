
// 苗栗路況通 6.0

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
let finishedMode = "";
let points = [];
let drawing = false;
let detectedStart = "";
let detectedEnd = "";
let drawingVersion = 0;

let analysisVersion = 0;
let analysisQueue = Promise.resolve();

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

const alternatives = new Map();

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

function toast(message) {
    $("toast").textContent = message;
    $("toast").hidden = false;

    clearTimeout(toast.timer);

    toast.timer = setTimeout(() => {
        $("toast").hidden = true;
    }, 5000);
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
    localStorage.setItem(
        STORAGE,
        JSON.stringify({
            routes: state.routes,
            notifications: state.notifications
        })
    );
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
            toast(
                fresh.length === 1
                    ? fresh[0].message
                    : `收到 ${fresh.length} 則新路況通知`
            );
        }
    }
}

function formatTime(value) {
    return new Date(value).toLocaleString("zh-TW");
}

function updateAddresses() {
    const road = $("road").value;

    const numbers = Object.keys(
        addresses[road] || {}
    ).sort((a, b) =>
        a.localeCompare(b, "zh-TW", { numeric: true })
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
        : "目前無靜態門牌資料，可繪製路段後辨識";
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

function resetDrawing() {
    drawingVersion++;
    drawing = false;
    drawMode = "";
    finishedMode = "";
    points = [];
    detectedStart = "";
    detectedEnd = "";

    drawLayer.clearLayers();

    map.dragging.enable();
    map.doubleClickZoom.enable();

    $("drawHint").textContent = "尚未繪製路段";
    $("finish").disabled = true;
    $("identify").disabled = true;
    $("saveRoute").disabled = true;
}

function startDrawing(mode) {
    if (!ready) return;

    resetDrawing();

    drawMode = mode;
    drawing = true;

    map.doubleClickZoom.disable();

    $("finish").disabled = false;

    $("drawHint").textContent =
        mode === "route"
            ? "沿著常用路線逐點點擊，完成後按結束繪製"
            : "沿著異常路段逐點點擊，完成後按結束繪製";
}

function redrawDraft() {
    drawLayer.clearLayers();

    if (!points.length) return;

    L.polyline(points, {
        color: drawMode === "route"
            ? "#2563eb"
            : "#eab308",
        weight: 6
    }).addTo(drawLayer);

    L.circleMarker(points[0], {
        radius: 5,
        color: "#142438"
    }).addTo(drawLayer);
}

map.on("click", event => {
    if (!drawing) return;

    points.push([
        event.latlng.lat,
        event.latlng.lng
    ]);

    redrawDraft();
});

$("draw").onclick = () => startDrawing("report");
$("drawRoute").onclick = () => startDrawing("route");

$("finish").onclick = () => {
    if (points.length < 2) {
        toast("請至少點選兩個位置");
        return;
    }

    drawing = false;
    finishedMode = drawMode;

    map.doubleClickZoom.enable();

    $("finish").disabled = true;
    $("identify").disabled = finishedMode !== "report";
    $("saveRoute").disabled = finishedMode !== "route";

    $("drawHint").textContent =
        finishedMode === "route"
            ? "常用路線已完成，請輸入名稱並儲存"
            : "異常路段已完成，可辨識道路或直接通報";
};

$("cancel").onclick = resetDrawing;

$("reset").onclick = () => {
    map.setView([24.55, 120.818], 15);
};

$("road").onchange = updateAddresses;

// 道路與門牌辨識

let reverseQueue = Promise.resolve();
const reverseCache = new Map();

function reverseGeocode(point) {
    const key = point.map(v => v.toFixed(5)).join(",");

    if (reverseCache.has(key)) {
        return Promise.resolve(reverseCache.get(key));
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
            throw new Error("道路辨識服務暫時無法使用");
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

    reverseQueue = task.catch(() => {}).then(
        () => new Promise(resolve =>
            setTimeout(resolve, 1200)
        )
    );

    return task;
}

$("identify").onclick = async () => {
    if (finishedMode !== "report") return;

    const version = drawingVersion;
    const first = points[0];
    const last = points[points.length - 1];

    $("identify").disabled = true;
    $("drawHint").textContent = "正在辨識道路與門牌……";

    try {
        const start = await reverseGeocode(first);
        const end = await reverseGeocode(last);

        if (version !== drawingVersion) return;

        if (start.road && start.road === end.road) {
            $("road").value = start.road;

            updateAddresses();

            detectedStart = start.number;
            detectedEnd = end.number;

            setDetectedNumber("start", detectedStart);
            setDetectedNumber("end", detectedEnd);

            $("drawHint").textContent =
                `推估道路：${start.road}，請確認門牌`;
        } else {
            $("drawHint").textContent =
                "無法確認單一道路，請手動選擇道路";
        }

    } catch (error) {
        if (version === drawingVersion) {
            $("drawHint").textContent =
                "辨識失敗，畫線仍已保留，可手動通報";
        }
    } finally {
        if (version === drawingVersion) {
            $("identify").disabled = false;
        }
    }
};

// 新增雲端路況通報

$("form").onsubmit = async event => {
    event.preventDefault();

    if (!ready) return;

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
        resetDrawing();

        toast("通報成功，已同步至雲端");

    } catch (error) {
        toast(error.message);
    } finally {
        $("submit").disabled = !ready;
    }
};

// 儲存常用路線

$("saveRoute").onclick = () => {
    if (finishedMode !== "route") return;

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

// 通知系統

$("bell").onclick = () => {
    const panel = $("notificationPanel");

    panel.hidden = !panel.hidden;
};

$("markRead").onclick = () => {
    applyState(callPython({
        action: "read_notifications"
    }));
};

$("closeNotifications").onclick = () => {
    $("notificationPanel").hidden = true;
};

function renderNotifications() {
    const unread = state.summary.unread || 0;

    $("unread").textContent = unread;
    $("unread").hidden = unread === 0;

    $("notificationList").innerHTML =
        state.notifications.length
            ? state.notifications.map(n => `
                <div class="item ${n.read ? "" : "unread"}">
                    <strong>${escapeHTML(n.routeName)}</strong>
                    <p>${escapeHTML(n.message)}</p>
                    <div class="small">
                        ${escapeHTML(formatTime(n.time))}
                    </div>
                    <button class="secondary full"
                        data-route="${escapeHTML(n.routeId)}">
                        查看常用路線
                    </button>
                </div>
            `).join("")
            : '<p class="small">目前沒有路況通知</p>';
}

// 地圖及清單呈現

function render() {
    reportLayer.clearLayers();
    routeLayer.clearLayers();

    for (const report of state.reports) {
        if (!Array.isArray(report.points)) continue;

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
            opacity: 0.65,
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
                <p>${escapeHTML(report.startNumber || "未確認")}
                    ～ ${escapeHTML(report.endNumber || "未確認")}</p>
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
            const status = state.routeStatus[route.id] || {};
            const affected = status.affected || [];
            const alt = alternatives.get(route.id);

            let analysis = "";

            if (affected.length) {
                if (alt?.status === "success") {
                    analysis = `
                        <p class="good">
                            已找到避開通報的替代路線
                        </p>
                        <div class="small">
                            預估 ${Math.ceil(alt.route.duration / 60)} 分鐘，
                            ${(alt.route.distance / 1000).toFixed(2)} 公里
                        </div>
                        <button class="full"
                            data-alternative="${escapeHTML(route.id)}">
                            顯示替代路線
                        </button>
                    `;
                } else {
                    analysis = `<p class="small">${
                        escapeHTML(alt?.message || "等待替代路線分析")
                    }</p>`;
                }
            }

            return `
                <div class="item">
                    <h3>${escapeHTML(route.name)}</h3>
                    <div class="small">
                        繪製距離約
                        ${((status.distance || 0) / 1000).toFixed(2)} 公里
                    </div>
                    <p class="${affected.length ? "warning" : "good"}">
                        ${affected.length
                            ? `受到 ${affected.length} 筆通報影響`
                            : "目前無異常通報"}
                    </p>
                    ${analysis}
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
}

// OSRM 替代路線分析

async function requestRoutes(points, alternative = true) {
    const coordinates = points.map(
        p => `${p[1]},${p[0]}`
    ).join(";");

    const url =
        `https://router.project-osrm.org/route/v1/driving/${coordinates}` +
        `?alternatives=${alternative}&overview=full&geometries=geojson`;

    const response = await fetch(url, {
        signal: AbortSignal.timeout(15000)
    });

    if (!response.ok) {
        throw new Error("路線規劃服務暫時無法使用");
    }

    const data = await response.json();

    if (data.code !== "Ok") {
        throw new Error("無法取得道路路線");
    }

    return data.routes.map(route => ({
        points: route.geometry.coordinates.map(
            p => [p[1], p[0]]
        ),
        duration: route.duration,
        distance: route.distance
    }));
}

function scheduleAnalysis() {
    const version = ++analysisVersion;

    alternatives.clear();
    alternativeLayer.clearLayers();

    $("analysis").textContent =
        "若常用路線受阻，系統將分析替代路線";

    render();

    analysisQueue = analysisQueue
        .catch(() => {})
        .then(async () => {
            if (version !== analysisVersion) return;

            for (const route of state.routes) {
                if (version !== analysisVersion) return;

                const affected =
                    state.routeStatus[route.id]?.affected || [];

                if (!affected.length) continue;

                alternatives.set(route.id, {
                    status: "loading",
                    message: "正在分析替代路線……"
                });

                render();

                try {
                    const candidates = await requestRoutes([
                        route.start,
                        route.end
                    ]);

                    if (version !== analysisVersion) return;

                    // 以繪製路線的距離估算基準車程。
                    // 暫定平均速度為每小時 30 公里。
                    const distance =
                        state.routeStatus[route.id].distance;

                    const baseline = distance / (30000 / 3600);

                    const result = callPython({
                        action: "analyze",
                        candidates,
                        baseline
                    });

                    if (result.result) {
                        alternatives.set(route.id, {
                            status: "success",
                            route: result.result,
                            baseline
                        });
                    } else {
                        alternatives.set(route.id, {
                            status: "empty",
                            message: "目前沒有可確認避開通報的候選路線"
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

                await new Promise(resolve =>
                    setTimeout(resolve, 1200)
                );
            }
        });
}

function showAlternative(id) {
    const alternative = alternatives.get(id);

    if (alternative?.status !== "success") return;

    const route = alternative.route;

    alternativeLayer.clearLayers();

    const line = L.polyline(route.points, {
        color: "#16a34a",
        weight: 7
    }).addTo(alternativeLayer);

    map.fitBounds(line.getBounds(), {
        padding: [30, 30]
    });

    const originalMinutes =
        Math.ceil(alternative.baseline / 60);

    const newMinutes =
        Math.ceil(route.duration / 60);

    const difference =
        newMinutes - originalMinutes;

    $("analysis").innerHTML = `
        <strong class="good">建議替代路線</strong>
        <p>原路線粗估：${originalMinutes} 分鐘</p>
        <p>替代路線預估：${newMinutes} 分鐘</p>
        <p>時間差：${difference > 0 ? "+" : ""}${difference} 分鐘</p>
        <p>距離：${(route.distance / 1000).toFixed(2)} 公里</p>
        <p>${route.similarTime
            ? "符合車程相近的推薦條件"
            : "車程可能較長，但已避開現有通報"}</p>
        <div class="small">
            原路線以平均時速 30 公里粗估；
            替代路線由 OSRM 提供，非即時車流資料。
        </div>
    `;
}

// 清單按鈕

document.addEventListener("click", async event => {
    const button = event.target.closest("button");

    if (!button) return;

    const data = button.dataset;

    if (data.route) {
        const route = state.routes.find(
            r => r.id === data.route
        );

        if (route) {
            map.fitBounds(L.latLngBounds(route.points));
            $("notificationPanel").hidden = true;
        }
    }

    if (data.report) {
        const report = state.reports.find(
            r => r.id === data.report
        );

        if (report) {
            map.fitBounds(L.latLngBounds(report.points));
        }
    }

    if (data.deleteRoute) {
        if (!confirm("確定刪除此常用路線？")) return;

        applyState(callPython({
            action: "delete_route",
            id: data.deleteRoute
        }));

        scheduleAnalysis();
    }

    if (data.deleteReport) {
        if (!confirm("確定刪除此路況通報？")) return;

        try {
            await deleteCloudReport(data.deleteReport);
            toast("通報已刪除");
        } catch (error) {
            toast(error.message);
        }
    }

    if (data.alternative) {
        showAlternative(data.alternative);
    }
});

// 初始化 Python 與 Firebase

async function initialize() {
    try {
        $("status").textContent = "正在載入 Python……";

        const py = await loadPyodide();

        for (const filename of [
            "database.py",
            "U1358020.py",
            "U1358025.py",
            "main.py"
        ]) {
            const response = await fetch(
                `./${filename}?v=60`,
                { cache: "no-store" }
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

        try {
            const response = await fetch(
                "./addresses.json?v=60"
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
                    toast(error.message);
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

        render();

    } catch (error) {
        $("status").textContent =
            `初始化失敗：${error.message}`;

        console.error(error);
    }
}

initialize();
