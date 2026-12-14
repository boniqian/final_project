
// ==========================================
// 苗栗路況通 4.0
// ==========================================

const $ = id => document.getElementById(id);

const roads = [
    "中正路",
    "中山路",
    "恭敬路",
    "新東街",
    "至公路"
];

const colors = {
    "道路施工": "#e88b13",
    "交通事故": "#e53935",
    "道路封閉": "#333333",
    "其他路況": "#2563eb"
};

const center = [24.5500, 120.8180];

// ==========================================
// 1. OpenStreetMap 地圖
// ==========================================

const map = L.map("map").setView(center, 15);

L.tileLayer(
    "https://tile.openstreetmap.org/{z}/{x}/{y}.png",
    {
        maxZoom: 19,
        attribution:
            '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
    }
).addTo(map);

const reportLayer = L.layerGroup().addTo(map);
const drawingLayer = L.layerGroup().addTo(map);

$("resetMapBtn").onclick = () => {
    map.setView(center, 15);
};

window.addEventListener("resize", () => {
    map.invalidateSize();
});

setTimeout(() => map.invalidateSize(), 500);

// ==========================================
// 2. 本地門牌資料庫
// ==========================================

let addressDatabase = {};

let databaseReady = false;

let databaseError = false;

let drawPoints = [];

let drawingMode = false;

let pointerDown = false;

let drawLine = null;

async function loadDatabase() {

    const controller = new AbortController();

    const timer = setTimeout(
        () => controller.abort(),
        5000
    );

    try {

        const response = await fetch(
            "./addresses.json?v=40",
            { signal: controller.signal }
        );

        if (!response.ok) {
            throw new Error("資料庫讀取失敗");
        }

        addressDatabase = await response.json();

        databaseReady = true;

        const total = roads.reduce(
            (sum, road) =>
                sum + getAddresses(road).length,
            0
        );

        $("status").textContent =
            total > 0
            ? `門牌資料庫已載入，共 ${total} 筆資料。`
            : "門牌資料庫尚未建立，可先使用地圖繪製通報。";

    } catch (error) {

        databaseError = true;

        $("status").textContent =
            "門牌資料庫無法讀取，仍可使用地圖繪製。";

    } finally {

        clearTimeout(timer);

        updateNumberOptions(true);
    }
}

function getAddresses(road) {

    const entries = addressDatabase[road];

    if (!Array.isArray(entries)) {
        return [];
    }

    return entries.filter(item =>
        item.number != null &&
        Number.isFinite(item.lat) &&
        Number.isFinite(item.lng)
    );
}

// ==========================================
// 3. 門牌下拉選單
// ==========================================

function addOption(select, value, label) {

    const option = document.createElement("option");

    option.value = value;
    option.textContent = label;

    select.appendChild(option);
}

function updateNumberOptions(preserve = false) {

    const road = $("road").value;

    const start = $("startNumber");
    const end = $("endNumber");

    const previousStart = start.value;
    const previousEnd = end.value;

    start.replaceChildren();
    end.replaceChildren();

    addOption(start, "", "起始門牌");
    addOption(end, "", "結束門牌");

    const addresses = getAddresses(road)
        .slice()
        .sort((a, b) =>
            String(a.number).localeCompare(
                String(b.number),
                "zh-TW",
                { numeric: true }
            )
        );

    for (const address of addresses) {

        addOption(
            start,
            String(address.number),
            address.number + "號"
        );

        addOption(
            end,
            String(address.number),
            address.number + "號"
        );
    }

    const hasDrawing = drawPoints.length >= 2;

    if (hasDrawing) {

        addOption(start, "unknown", "門牌不明");
        addOption(end, "unknown", "門牌不明");
    }

    const enabled =
        !!road &&
        (addresses.length > 0 || hasDrawing);

    start.disabled = !enabled;
    end.disabled = !enabled;

    if (preserve) {

        start.value = previousStart;
        end.value = previousEnd;
    }

    if (hasDrawing) {

        if (!start.value) start.value = "unknown";
        if (!end.value) end.value = "unknown";
    }

    if (!road) {

        $("rangeHint").textContent =
            "請先選擇道路";

    } else if (addresses.length > 0) {

        $("rangeHint").textContent =
            `${road}：共 ${addresses.length} 筆門牌`;

    } else if (!databaseReady && !databaseError) {

        $("rangeHint").textContent =
            "正在讀取本地資料庫，最多等待5秒。";

    } else {

        $("rangeHint").textContent =
            "此道路尚無門牌資料，請使用地圖繪製。";
    }
}

$("road").onchange = () => {
    updateNumberOptions();
};

function findAddress(road, number) {

    return getAddresses(road).find(
        item => String(item.number) === String(number)
    );
}

// ==========================================
// 4. 地圖繪製
// ==========================================

const mapElement = $("map");

function setDrawingMode(enabled) {

    drawingMode = enabled;

    mapElement.classList.toggle(
        "drawing", enabled
    );

    $("drawBtn").classList.toggle(
        "active", enabled
    );

    if (enabled) {

        map.dragging.disable();
        map.touchZoom.disable();
        map.doubleClickZoom.disable();
        map.scrollWheelZoom.disable();

    } else {

        map.dragging.enable();
        map.touchZoom.enable();
        map.doubleClickZoom.enable();
        map.scrollWheelZoom.enable();
    }
}

function clearDrawing() {

    drawingLayer.clearLayers();

    drawPoints = [];
    drawLine = null;
    pointerDown = false;

    setDrawingMode(false);

    $("identifyBtn").disabled = true;

    $("drawHint").textContent =
        "可使用滑鼠或手指沿著道路畫線。";

    updateNumberOptions(true);
}

$("drawBtn").onclick = () => {

    clearDrawing();

    setDrawingMode(true);

    $("drawHint").textContent =
        "請按住滑鼠或手指，沿道路畫線。";
};

function eventToPoint(event) {

    const rect = mapElement.getBoundingClientRect();

    const point = map.containerPointToLatLng([
        event.clientX - rect.left - mapElement.clientLeft,
        event.clientY - rect.top - mapElement.clientTop
    ]);

    return [point.lat, point.lng];
}

mapElement.addEventListener(
    "pointerdown",
    event => {

        if (!drawingMode || pointerDown) return;

        if (event.target.closest(".leaflet-control")) {
            return;
        }

        if (event.button !== 0) return;

        event.preventDefault();
        event.stopPropagation();

        pointerDown = true;

        mapElement.setPointerCapture(event.pointerId);

        drawingLayer.clearLayers();

        drawPoints = [eventToPoint(event)];

        drawLine = L.polyline(
            drawPoints,
            {
                color: "#ffb900",
                weight: 8,
                opacity: 0.9
            }
        ).addTo(drawingLayer);

    },
    true
);

mapElement.addEventListener(
    "pointermove",
    event => {

        if (!drawingMode || !pointerDown) return;

        event.preventDefault();

        const point = eventToPoint(event);

        const previous =
            drawPoints[drawPoints.length - 1];

        if (map.distance(previous, point) < 2) {
            return;
        }

        drawPoints.push(point);

        drawLine.setLatLngs(drawPoints);
    }
);

mapElement.addEventListener(
    "pointerup",
    event => {

        if (!pointerDown) return;

        const point = eventToPoint(event);

        if (
            map.distance(
                drawPoints[drawPoints.length - 1],
                point
            ) >= 2
        ) {
            drawPoints.push(point);
            drawLine.setLatLngs(drawPoints);
        }

        pointerDown = false;

        if (
            mapElement.hasPointerCapture(event.pointerId)
        ) {
            mapElement.releasePointerCapture(
                event.pointerId
            );
        }

        setDrawingMode(false);

        if (drawPoints.length < 2) {

            clearDrawing();

            $("drawHint").textContent =
                "繪製距離太短，請重新繪製。";

            return;
        }

        $("identifyBtn").disabled = false;

        identifyDrawing();
    }
);

mapElement.addEventListener(
    "pointercancel",
    clearDrawing
);

$("cancelDrawBtn").onclick = clearDrawing;

// ==========================================
// 5. 本地門牌自動辨識
// ==========================================

function nearestAddress(point, road) {

    let nearest = null;

    let shortest = Infinity;

    for (const address of getAddresses(road)) {

        const distance = map.distance(
            point,
            [address.lat, address.lng]
        );

        if (distance < shortest) {

            shortest = distance;

            nearest = address;
        }
    }

    return {
        address: nearest,
        distance: shortest
    };
}

function identifyDrawing() {

    if (drawPoints.length < 2) return;

    const first = drawPoints[0];

    const last =
        drawPoints[drawPoints.length - 1];

    let best = null;

    for (const road of roads) {

        const a = nearestAddress(first, road);

        const b = nearestAddress(last, road);

        if (!a.address || !b.address) continue;

        // 兩端都必須在附近門牌40公尺內

        if (a.distance > 40 || b.distance > 40) {
            continue;
        }

        const score = a.distance + b.distance;

        if (!best || score < best.score) {

            best = {
                road,
                start: a.address,
                end: b.address,
                score
            };
        }
    }

    if (!best) {

        updateNumberOptions();

        $("drawHint").textContent =
            "已保留繪製座標，但無法確認附近門牌。" +
            "請手動選擇道路後送出通報。";

        return;
    }

    $("road").value = best.road;

    updateNumberOptions();

    $("startNumber").value =
        String(best.start.number);

    $("endNumber").value =
        String(best.end.number);

    $("drawHint").textContent =
        `附近門牌推估：${best.road} ` +
        `${best.start.number}號至${best.end.number}號。` +
        "請確認後送出。";
}

$("identifyBtn").onclick = identifyDrawing;

// ==========================================
// 6. 讀取通報紀錄
// ==========================================

let reports = [];

try {

    const stored = JSON.parse(
        localStorage.getItem("miaoliReportsV2") || "[]"
    );

    if (Array.isArray(stored)) {

        reports = stored.filter(report =>
            Array.isArray(report.points) &&
            report.points.length >= 2 &&
            Array.isArray(report.start) &&
            Array.isArray(report.end)
        );
    }

} catch {

    reports = [];
}

function saveReports() {

    try {

        localStorage.setItem(
            "miaoliReportsV2",
            JSON.stringify(reports)
        );

        return true;

    } catch {

        return false;
    }
}

// ==========================================
// 7. 送出通報
// ==========================================

$("reportForm").onsubmit = event => {

    event.preventDefault();

    if (pointerDown || drawingMode) {

        alert("請先完成地圖繪製。");

        return;
    }

    const road = $("road").value;

    const type = $("type").value;

    let startNumber = $("startNumber").value;

    let endNumber = $("endNumber").value;

    const description =
        $("description").value.trim() || "無詳細說明";

    if (!roads.includes(road)) {

        alert("請先選擇道路。");

        return;
    }

    let start;
    let end;
    let points;
    let mode;

    // A. 地圖繪製通報
    // 不查詢任何外部地址服務

    if (drawPoints.length >= 2) {

        points = drawPoints.map(p => [...p]);

        start = points[0];

        end = points[points.length - 1];

        if (!startNumber || startNumber === "unknown") {
            startNumber = "門牌不明";
        }

        if (!endNumber || endNumber === "unknown") {
            endNumber = "門牌不明";
        }

        mode = "使用者繪製路段";

    } else {

        // B. 門牌區間通報
        // 直接讀取資料庫座標

        const addressA =
            findAddress(road, startNumber);

        const addressB =
            findAddress(road, endNumber);

        if (!addressA || !addressB) {

            alert(
                "請選擇有效門牌，或使用地圖繪製功能。"
            );

            return;
        }

        start = [addressA.lat, addressA.lng];

        end = [addressB.lat, addressB.lng];

        points = [start, end];

        mode = "門牌區間示意連線";
    }

    const report = {

        id: Date.now() + "-" + Math.random(),

        road,

        startNumber,

        endNumber,

        type,

        description,

        time: new Date().toLocaleString("zh-TW"),

        start,

        end,

        points,

        mode
    };

    reports.unshift(report);

    const saved = saveReports();

    renderReports();

    map.fitBounds(
        L.latLngBounds(points),
        {
            padding: [50, 50],
            maxZoom: 17
        }
    );

    $("reportForm").reset();

    clearDrawing();

    $("status").textContent =
        saved
        ? "路況通報成功！"
        : "通報已建立，但瀏覽器無法永久儲存。";
};

// ==========================================
// 8. 地圖與通報列表
// ==========================================

function formatNumber(number) {

    if (!number || number === "門牌不明") {
        return "門牌不明";
    }

    return number + "號";
}

function reportTitle(report) {

    return report.road + " " +
        formatNumber(report.startNumber) +
        " 至 " +
        formatNumber(report.endNumber);
}

function createPopup(report) {

    const box = document.createElement("div");

    const title = document.createElement("strong");

    title.textContent = reportTitle(report);

    const type = document.createElement("p");

    type.textContent = report.type;

    const description = document.createElement("p");

    description.textContent = report.description;

    const time = document.createElement("small");

    time.textContent = report.time;

    const mode = document.createElement("p");

    mode.textContent = report.mode;

    box.append(
        title,
        type,
        description,
        time,
        mode
    );

    return box;
}

function renderReports() {

    reportLayer.clearLayers();

    const list = $("reportList");

    list.replaceChildren();

    if (reports.length === 0) {

        const empty = document.createElement("div");

        empty.className = "empty";

        empty.textContent = "目前沒有路況通報";

        list.appendChild(empty);

        return;
    }

    for (const report of reports) {

        const color = colors[report.type] || "#2563eb";

        const line = L.polyline(
            report.points,
            {
                color,
                weight: 8,
                opacity: 0.85,
                dashArray:
                    report.mode === "門牌區間示意連線"
                    ? "10, 8"
                    : null
            }
        ).addTo(reportLayer);

        line.bindPopup(createPopup(report));

        [report.start, report.end].forEach(
            (point, index) => {

                const marker = L.circleMarker(
                    point,
                    {
                        radius: 9,
                        color: "#ffffff",
                        weight: 3,
                        fillColor: color,
                        fillOpacity: 1
                    }
                ).addTo(reportLayer);

                const label = document.createElement("span");

                label.textContent =
                    index === 0
                    ? "起點：" + formatNumber(report.startNumber)
                    : "終點：" + formatNumber(report.endNumber);

                marker.bindTooltip(label);

                marker.bindPopup(createPopup(report));
            }
        );

        const item = document.createElement("div");

        item.className = "report-item";

        const tag = document.createElement("span");

        tag.className = "event-tag";

        tag.style.backgroundColor = color;

        tag.textContent = report.type;

        const info = document.createElement("div");

        info.className = "report-info";

        const title = document.createElement("strong");

        title.textContent = reportTitle(report);

        const description = document.createElement("p");

        description.textContent = report.description;

        const time = document.createElement("small");

        time.textContent = report.time;

        info.append(title, description, time);

        info.onclick = () => {

            map.fitBounds(
                L.latLngBounds(report.points),
                {
                    padding: [50, 50],
                    maxZoom: 17
                }
            );

            line.openPopup();
        };

        const deleteButton =
            document.createElement("button");

        deleteButton.className = "delete-btn";

        deleteButton.textContent = "刪除";

        deleteButton.onclick = () => {

            reports = reports.filter(
                item => item.id !== report.id
            );

            saveReports();

            renderReports();
        };

        item.append(tag, info, deleteButton);

        list.appendChild(item);
    }
}

// ==========================================
// 9. 清除全部通報
// ==========================================

$("clearBtn").onclick = () => {

    if (confirm("確定清除全部通報？")) {

        reports = [];

        saveReports();

        renderReports();
    }
};

// ==========================================
// 10. 初始化
// ==========================================

updateNumberOptions();

renderReports();

loadDatabase();
