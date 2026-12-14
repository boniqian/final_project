
// ==========================================
// 苗栗路況通 3.0
// ==========================================

const $ = id => document.getElementById(id);

const roadNames = [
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
// 1. 建立地圖
// 只使用 OpenStreetMap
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

$("resetMapBtn").addEventListener("click", () => {
    map.setView(center, 15);
});

window.addEventListener("resize", () => {
    map.invalidateSize();
});

setTimeout(() => map.invalidateSize(), 500);

// ==========================================
// 2. 基本狀態
// ==========================================

let busy = false;
let drawingMode = false;
let pointerDown = false;

let drawPoints = [];
let drawLine = null;

let addressLoadVersion = 0;

const addressCache = new Map();
const pendingAddresses = new Map();

let currentAddresses = new Map();

function normalize(value) {
    return String(value || "")
        .trim()
        .replace(/號/g, "")
        .replace(/臺/g, "台")
        .replace(/之/g, "-")
        .replace(/\s/g, "");
}

function setStatus(message) {
    $("status").textContent = message;
}

function setBusy(value) {

    busy = value;

    $("submitBtn").disabled = value;
    $("drawBtn").disabled = value;
    $("cancelDrawBtn").disabled = value;
    $("resetMapBtn").disabled = value;

    $("identifyBtn").disabled =
        value || drawPoints.length < 2;

    $("road").disabled = value;
    $("type").disabled = value;
    $("description").disabled = value;

    updateInputState();
}

// ==========================================
// 3. 將門牌輸入框改為真正的下拉選單
// 不需要修改 HTML
// ==========================================

function replaceWithSelect(id) {

    const old = $(id);

    const select = document.createElement("select");

    select.id = id;
    select.disabled = true;

    select.setAttribute(
        "aria-label",
        id === "startNumber"
            ? "起始門牌"
            : "結束門牌"
    );

    select.style.minWidth = "0";
    select.style.flex = "1";
    select.style.padding = "10px 6px";

    old.replaceWith(select);
}

replaceWithSelect("startNumber");
replaceWithSelect("endNumber");

function addOption(select, value, label) {

    const option = document.createElement("option");

    option.value = value;
    option.textContent = label;

    select.appendChild(option);
}

function resetSelect(select, label) {

    select.replaceChildren();

    addOption(select, "", label);
}

function updateInputState() {

    const hasRoad =
        roadNames.includes($("road").value);

    const hasAddresses =
        currentAddresses.size > 0;

    const hasDrawing =
        drawPoints.length >= 2 && !pointerDown;

    $("startNumber").disabled =
        busy || !hasRoad ||
        (!hasAddresses && !hasDrawing);

    $("endNumber").disabled =
        busy || !hasRoad ||
        (!hasAddresses && !hasDrawing);
}

// ==========================================
// 4. 取得真實門牌及座標
// ==========================================

async function loadRoadAddresses(road) {

    if (!roadNames.includes(road)) {
        throw new Error("不支援此道路");
    }

    if (addressCache.has(road)) {
        return addressCache.get(road);
    }

    if (pendingAddresses.has(road)) {
        return pendingAddresses.get(road);
    }

    const task = (async () => {

        const query = `
            [out:json][timeout:25];

            nwr
                ["addr:street"="${road}"]
                ["addr:housenumber"]
                (24.53,120.79,24.58,120.85);

            out center;
        `;

        const controller = new AbortController();

        const timer = setTimeout(
            () => controller.abort(),
            35000
        );

        try {

            const response = await fetch(
                "https://overpass-api.de/api/interpreter",
                {
                    method: "POST",
                    body: new URLSearchParams({
                        data: query
                    }),
                    signal: controller.signal
                }
            );

            if (!response.ok) {
                throw new Error("門牌資料載入失敗");
            }

            const data = await response.json();

            const addresses = new Map();

            for (const item of data.elements || []) {

                const tags = item.tags || {};

                const number =
                    normalize(tags["addr:housenumber"]);

                const lat =
                    item.lat ?? item.center?.lat;

                const lng =
                    item.lon ?? item.center?.lon;

                if (
                    number &&
                    Number.isFinite(lat) &&
                    Number.isFinite(lng)
                ) {

                    addresses.set(
                        number,
                        [lat, lng]
                    );
                }
            }

            addressCache.set(road, addresses);

            return addresses;

        } finally {

            clearTimeout(timer);
        }

    })();

    pendingAddresses.set(road, task);

    try {

        return await task;

    } finally {

        pendingAddresses.delete(road);
    }
}

// ==========================================
// 5. 更新道路門牌選單
// ==========================================

function fillNumberOptions() {

    const startSelect = $("startNumber");
    const endSelect = $("endNumber");

    resetSelect(startSelect, "起始門牌");
    resetSelect(endSelect, "結束門牌");

    const numbers = [...currentAddresses.keys()]
        .sort((a, b) =>
            a.localeCompare(
                b,
                "zh-TW",
                { numeric: true }
            )
        );

    for (const number of numbers) {

        addOption(
            startSelect,
            number,
            number
        );

        addOption(
            endSelect,
            number,
            number
        );
    }

    // 畫線模式允許使用未收錄門牌

    if (drawPoints.length >= 2) {

        addOption(
            startSelect,
            "__unknown",
            "門牌不明"
        );

        addOption(
            endSelect,
            "__unknown",
            "門牌不明"
        );

        addOption(
            startSelect,
            "__manual",
            "手動輸入"
        );

        addOption(
            endSelect,
            "__manual",
            "手動輸入"
        );
    }

    updateInputState();
}

async function updateNumberOptions() {

    const version = ++addressLoadVersion;

    const road = $("road").value;

    currentAddresses = new Map();

    fillNumberOptions();

    if (!roadNames.includes(road)) {

        $("rangeHint").textContent =
            "請先選擇道路名稱";

        return;
    }

    $("rangeHint").textContent =
        "正在載入 " + road + " 的門牌資料……";

    try {

        const addresses =
            await loadRoadAddresses(road);

        if (version !== addressLoadVersion) {
            return;
        }

        currentAddresses = addresses;

        fillNumberOptions();

        $("rangeHint").textContent =
            addresses.size > 0
                ? `已載入 ${addresses.size} 筆有座標的門牌`
                : "此道路沒有收錄門牌，請使用地圖繪製";

    } catch (error) {

        if (version !== addressLoadVersion) {
            return;
        }

        fillNumberOptions();

        $("rangeHint").textContent =
            "門牌載入失敗，仍可使用地圖繪製通報";
    }
}

$("road").addEventListener("change", () => {

    clearDrawing();

    updateNumberOptions();
});

// ==========================================
// 6. 手動門牌輸入
// ==========================================

function setNumberValue(select, number) {

    number = normalize(number);

    if (!number) {

        select.value = "__unknown";

        return;
    }

    const exists = [...select.options]
        .some(option => option.value === number);

    if (!exists) {

        addOption(
            select,
            number,
            number + "（繪製辨識／手動）"
        );
    }

    select.value = number;
}

function handleManualNumber(event) {

    const select = event.target;

    if (select.value !== "__manual") return;

    const number = prompt(
        "請輸入門牌號碼，例如 327 或 327之1"
    );

    if (
        number &&
        /^\d+(?:[-之]\d+)?$/.test(number.trim())
    ) {

        setNumberValue(select, number);

    } else {

        select.value = "__unknown";
    }
}

$("startNumber").addEventListener(
    "change",
    handleManualNumber
);

$("endNumber").addEventListener(
    "change",
    handleManualNumber
);

// ==========================================
// 7. 地圖繪製
// ==========================================

const mapElement = $("map");

function setDrawingMode(enabled) {

    drawingMode = enabled;

    $("drawBtn").classList.toggle(
        "active",
        enabled
    );

    mapElement.classList.toggle(
        "drawing",
        enabled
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
        "可使用滑鼠或觸控繪製路段。";

    fillNumberOptions();
}

$("drawBtn").addEventListener("click", () => {

    if (busy) return;

    clearDrawing();

    setDrawingMode(true);

    $("drawHint").textContent =
        "請按住滑鼠或手指，沿著道路畫線。";
});

function eventToPoint(event) {

    const rect =
        mapElement.getBoundingClientRect();

    const point = map.containerPointToLatLng([
        event.clientX - rect.left -
            mapElement.clientLeft,

        event.clientY - rect.top -
            mapElement.clientTop
    ]);

    return [point.lat, point.lng];
}

mapElement.addEventListener(
    "pointerdown",
    event => {

        if (!drawingMode || busy) return;

        if (event.target.closest(".leaflet-control")) {
            return;
        }

        if (event.button !== 0) return;

        event.preventDefault();
        event.stopPropagation();

        pointerDown = true;

        mapElement.setPointerCapture(
            event.pointerId
        );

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

        if (!drawingMode || !pointerDown) {
            return;
        }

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

async function finishDrawing(event) {

    if (!pointerDown) return;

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

    fillNumberOptions();

    $("identifyBtn").disabled = false;

    $("drawHint").textContent =
        "繪製完成，正在嘗試辨識地址……";

    // 畫完直接嘗試辨識

    await identifyDrawing();
}

mapElement.addEventListener(
    "pointerup",
    finishDrawing
);

mapElement.addEventListener(
    "pointercancel",
    () => {

        if (pointerDown) {
            clearDrawing();
        }
    }
);

$("cancelDrawBtn").addEventListener(
    "click",
    () => {

        if (!busy) {
            clearDrawing();
        }
    }
);

// ==========================================
// 8. 自動辨識道路及附近門牌
// ==========================================

const reverseCache = new Map();

let lastRequest = 0;
let requestQueue = Promise.resolve();

const sleep = ms =>
    new Promise(resolve => setTimeout(resolve, ms));

function reverseAddress(point) {

    const key =
        point.map(n => n.toFixed(6)).join(",");

    if (reverseCache.has(key)) {
        return Promise.resolve(reverseCache.get(key));
    }

    const task = requestQueue.then(async () => {

        if (reverseCache.has(key)) {
            return reverseCache.get(key);
        }

        const wait = Math.max(
            0,
            1100 - (Date.now() - lastRequest)
        );

        await sleep(wait);

        lastRequest = Date.now();

        const params = new URLSearchParams({
            lat: point[0],
            lon: point[1],
            format: "jsonv2",
            addressdetails: "1",
            zoom: "18",
            "accept-language": "zh-TW"
        });

        const controller = new AbortController();

        const timer = setTimeout(
            () => controller.abort(),
            12000
        );

        try {

            const response = await fetch(
                "https://nominatim.openstreetmap.org/reverse?"
                + params.toString(),
                {
                    signal: controller.signal
                }
            );

            if (!response.ok) {
                throw new Error("地址辨識失敗");
            }

            const data = await response.json();

            const address = data.address || {};

            reverseCache.set(key, address);

            return address;

        } finally {

            clearTimeout(timer);
        }
    });

    requestQueue = task.catch(() => {});

    return task;
}

function getRoad(address) {

    return address.road ||
           address.pedestrian ||
           address.residential ||
           "";
}

function nearestNumber(point, addresses) {

    let nearest = "";
    let shortest = Infinity;

    for (const [number, coordinate] of addresses) {

        const distance =
            map.distance(point, coordinate);

        if (distance < shortest) {

            shortest = distance;
            nearest = number;
        }
    }

    // 距離超過 40 公尺不自動猜測門牌

    return shortest <= 40 ? nearest : "";
}

async function identifyDrawing() {

    if (busy || drawPoints.length < 2) {
        return;
    }

    setBusy(true);

    $("drawHint").textContent =
        "正在辨識道路及附近門牌……";

    try {

        const start = drawPoints[0];

        const end =
            drawPoints[drawPoints.length - 1];

        const results = await Promise.allSettled([
            reverseAddress(start),
            reverseAddress(end)
        ]);

        const addressA =
            results[0].status === "fulfilled"
                ? results[0].value
                : {};

        const addressB =
            results[1].status === "fulfilled"
                ? results[1].value
                : {};

        const roadA = getRoad(addressA);
        const roadB = getRoad(addressB);

        let road = "";

        if (
            roadA === roadB &&
            roadNames.includes(roadA)
        ) {

            road = roadA;

        } else if (
            roadNames.includes(roadA) &&
            !roadB
        ) {

            road = roadA;

        } else if (
            roadNames.includes(roadB) &&
            !roadA
        ) {

            road = roadB;
        }

        if (!road) {

            $("drawHint").textContent =
                "無法確認兩端為同一條道路。" +
                "請確認繪製範圍，並手動選擇道路。";

            // 保留畫線，不阻止通報

            $("road").value = "";

            currentAddresses = new Map();

            fillNumberOptions();

            return;
        }

        $("road").value = road;

        await updateNumberOptions();

        const startNumber =
            (
                roadA === road
                    ? normalize(addressA.house_number)
                    : ""
            ) ||
            nearestNumber(start, currentAddresses);

        const endNumber =
            (
                roadB === road
                    ? normalize(addressB.house_number)
                    : ""
            ) ||
            nearestNumber(end, currentAddresses);

        setNumberValue(
            $("startNumber"),
            startNumber
        );

        setNumberValue(
            $("endNumber"),
            endNumber
        );

        $("drawHint").textContent =
            "辨識結果：" + road +
            "，起點 " +
            (startNumber || "門牌不明") +
            "，終點 " +
            (endNumber || "門牌不明") +
            "。請確認附近門牌後送出通報。";

        setStatus(
            "已取得繪製路段座標，" +
            "送出時不會再次查詢門牌。"
        );

    } catch (error) {

        $("drawHint").textContent =
            "地址辨識失敗，但繪製座標已保留。";

    } finally {

        setBusy(false);
    }
}

$("identifyBtn").addEventListener(
    "click",
    identifyDrawing
);

// ==========================================
// 9. 手動確認繪製道路
// ==========================================

// 辨識失敗時，允許選擇道路而不清除畫線

$("road").addEventListener(
    "change",
    event => {

        if (drawPoints.length < 2) return;

        event.stopImmediatePropagation();

        updateNumberOptions().then(() => {

            $("startNumber").value = "__unknown";
            $("endNumber").value = "__unknown";

            $("drawHint").textContent =
                "已手動選擇道路，繪製座標仍保留。";
        });

    },
    true
);

// ==========================================
// 10. 讀取與儲存資料
// ==========================================

let reports = [];

try {

    reports = JSON.parse(
        localStorage.getItem("miaoliReportsV2") || "[]"
    );

    if (!Array.isArray(reports)) {
        reports = [];
    }

    reports = reports.filter(report =>
        Array.isArray(report.points) &&
        report.points.length >= 2 &&
        Array.isArray(report.start) &&
        Array.isArray(report.end)
    );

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

        setStatus(
            "通報已建立，但瀏覽器無法儲存資料。"
        );

        return false;
    }
}

// ==========================================
// 11. 送出路況通報
// ==========================================

$("reportForm").addEventListener(
    "submit",
    async event => {

        event.preventDefault();

        if (busy || pointerDown) return;

        const road = $("road").value;

        const type = $("type").value;

        const description =
            $("description").value.trim();

        let startNumber =
            $("startNumber").value;

        let endNumber =
            $("endNumber").value;

        if (!roadNames.includes(road)) {

            alert("請先確認道路名稱");

            return;
        }

        if (!colors[type]) {

            alert("請選擇事件類型");

            return;
        }

        setBusy(true);

        $("submitBtn").textContent =
            "正在建立通報……";

        try {

            let start;
            let end;
            let points;
            let mode;

            // ==============================
            // A. 繪製路段模式
            // 不再次驗證門牌
            // ==============================

            if (drawPoints.length >= 2) {

                points =
                    drawPoints.map(p => [...p]);

                start = points[0];

                end =
                    points[points.length - 1];

                if (
                    !startNumber ||
                    startNumber.startsWith("__")
                ) {

                    startNumber = "門牌不明";
                }

                if (
                    !endNumber ||
                    endNumber.startsWith("__")
                ) {

                    endNumber = "門牌不明";
                }

                mode = "使用者繪製路段";

            } else {

                // ==========================
                // B. 真實門牌選擇模式
                // 直接使用已取得的座標
                // ==========================

                start =
                    currentAddresses.get(startNumber);

                end =
                    currentAddresses.get(endNumber);

                if (!start || !end) {

                    throw new Error(
                        "請選擇已收錄的起始及結束門牌，" +
                        "或使用地圖繪製功能。"
                    );
                }

                points = [start, end];

                mode = "門牌區間示意連線";
            }

            const report = {

                id: crypto.randomUUID(),

                road,

                startNumber,

                endNumber,

                type,

                description:
                    description || "無詳細說明",

                time:
                    new Date().toLocaleString("zh-TW"),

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

            clearDrawing();

            $("reportForm").reset();

            currentAddresses = new Map();

            fillNumberOptions();

            $("rangeHint").textContent =
                "請先選擇道路名稱";

            if (saved) {

                setStatus("路況通報成功！");
            }

        } catch (error) {

            setStatus(error.message);

            alert(error.message);

        } finally {

            setBusy(false);

            $("submitBtn").textContent =
                "送出通報";
        }
    }
);

// ==========================================
// 12. 地圖標記與通報列表
// ==========================================

function formatNumber(number) {

    if (
        !number ||
        number === "門牌不明"
    ) {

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

    const title =
        document.createElement("strong");

    title.textContent = reportTitle(report);

    const type = document.createElement("p");

    type.textContent = report.type;

    const description =
        document.createElement("p");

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

        const empty =
            document.createElement("div");

        empty.className = "empty";

        empty.textContent =
            "目前沒有路況通報";

        list.appendChild(empty);

        return;
    }

    for (const report of reports) {

        const color =
            colors[report.type] || "#2563eb";

        // 建立道路區間線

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

        line.bindPopup(
            createPopup(report)
        );

        // 建立起點及終點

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

                const label =
                    document.createElement("span");

                label.textContent =
                    index === 0
                        ? "起點：" +
                            formatNumber(report.startNumber)

                        : "終點：" +
                            formatNumber(report.endNumber);

                marker.bindTooltip(label);

                marker.bindPopup(
                    createPopup(report)
                );
            }
        );

        // 通報列表

        const item =
            document.createElement("div");

        item.className = "report-item";

        const tag =
            document.createElement("span");

        tag.className = "event-tag";

        tag.style.backgroundColor = color;

        tag.textContent = report.type;

        const info =
            document.createElement("div");

        info.className = "report-info";

        const title =
            document.createElement("strong");

        title.textContent = reportTitle(report);

        const description =
            document.createElement("p");

        description.textContent =
            report.description;

        const time =
            document.createElement("small");

        time.textContent = report.time;

        info.append(
            title,
            description,
            time
        );

        info.addEventListener("click", () => {

            map.fitBounds(
                L.latLngBounds(report.points),
                {
                    padding: [50, 50],
                    maxZoom: 17
                }
            );

            line.openPopup();
        });

        const deleteButton =
            document.createElement("button");

        deleteButton.className = "delete-btn";

        deleteButton.textContent = "刪除";

        deleteButton.addEventListener(
            "click",
            () => {

                reports = reports.filter(
                    item => item.id !== report.id
                );

                saveReports();

                renderReports();
            }
        );

        item.append(
            tag,
            info,
            deleteButton
        );

        list.appendChild(item);
    }
}

// ==========================================
// 13. 清除全部通報
// ==========================================

$("clearBtn").addEventListener("click", () => {

    if (confirm("確定清除全部通報紀錄？")) {

        reports = [];

        saveReports();

        renderReports();
    }
});

// ==========================================
// 14. 初始化
// ==========================================

document.title = "苗栗路況通 3.0";

document.querySelector("header h1").textContent =
    "苗栗路況通 3.0";

fillNumberOptions();

updateNumberOptions();

renderReports();

setStatus(
    "3.0 版本｜真實門牌選擇與地圖繪製通報"
);

setTimeout(() => map.invalidateSize(), 500);
