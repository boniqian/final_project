
// ==========================================
// 苗栗路況通 2.0
// ==========================================

const $ = id => document.getElementById(id);

const colors = {
    "道路施工": "#e88b13",
    "交通事故": "#e53935",
    "道路封閉": "#333333",
    "其他路況": "#2563eb"
};

const roadNames = [
    "中正路",
    "中山路",
    "恭敬路",
    "新東街",
    "至公路"
];

// ==========================================
// 1. 建立 OpenStreetMap 地圖
// ==========================================

const center = [24.5500, 120.8180];

const map = L.map("map").setView(center, 15);

const baseMap = L.tileLayer(
    "https://tile.openstreetmap.org/{z}/{x}/{y}.png",
    {
        maxZoom: 19,
        attribution:
            '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
    }
).addTo(map);

baseMap.on("tileerror", () => {
    $("status").textContent =
        "部分地圖圖磚載入失敗，請檢查網路或重新整理。";
});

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
// 2. 道路與門牌選擇
// ==========================================

let identifiedDrawing = null;

function updateNumberOptions() {

    const road = $("road").value;
    const enabled = roadNames.includes(road);

    $("startNumber").disabled = !enabled;
    $("endNumber").disabled = !enabled;

    $("numberOptions").replaceChildren();

    if (!enabled) {

        $("rangeHint").textContent =
            "請先選擇道路名稱";

        return;
    }

    // 常用門牌數字建議
    // 不代表這些門牌實際存在

    for (let n = 10; n <= 1000; n += 10) {

        const option = document.createElement("option");

        option.value = n;

        $("numberOptions").appendChild(option);
    }

    $("rangeHint").textContent =
        road + "｜請輸入實際門牌，送出時將查詢位置。";
}

$("road").addEventListener("change", () => {

    $("startNumber").value = "";
    $("endNumber").value = "";

    identifiedDrawing = null;

    updateNumberOptions();
});

$("startNumber").addEventListener("input", () => {
    identifiedDrawing = null;
});

$("endNumber").addEventListener("input", () => {
    identifiedDrawing = null;
});

// ==========================================
// 3. 地址查詢與快取
// ==========================================

const api =
    "https://nominatim.openstreetmap.org";

const cache = new Map();

let lastRequest = 0;

let requestQueue = Promise.resolve();

const sleep = ms =>
    new Promise(resolve => setTimeout(resolve, ms));

function normalize(text) {

    return String(text || "")
        .replace(/臺/g, "台")
        .replace(/\s/g, "")
        .replace(/號/g, "");
}

// 限制查詢速度，避免過度使用公共服務

function requestAddress(path, params) {

    const url =
        api + path + "?" +
        new URLSearchParams(params).toString();

    if (cache.has(url)) {
        return Promise.resolve(cache.get(url));
    }

    const task = requestQueue.then(async () => {

        if (cache.has(url)) {
            return cache.get(url);
        }

        const wait =
            Math.max(0, 1100 - (Date.now() - lastRequest));

        await sleep(wait);

        lastRequest = Date.now();

        const response = await fetch(url, {
            headers: {
                "Accept": "application/json"
            }
        });

        if (!response.ok) {

            throw new Error(
                "地址查詢服務暫時無法使用：" +
                response.status
            );
        }

        const result = await response.json();

        cache.set(url, result);

        return result;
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

function isMiaoliCity(address) {

    const area = [
        address.city,
        address.town,
        address.municipality,
        address.city_district
    ].join(" ");

    return area.includes("苗栗市");
}

// 將門牌轉換成實際經緯度

async function findAddress(road, number) {

    const results = await requestAddress(
        "/search",
        {
            q: "台灣苗栗縣苗栗市" +
               road + number + "號",

            format: "jsonv2",

            addressdetails: 1,

            countrycodes: "tw",

            limit: 5,

            "accept-language": "zh-TW"
        }
    );

    // 必須符合道路及門牌
    // 不接受只找到整條道路的結果

    const exact = results.find(result => {

        const address = result.address || {};

        return (
            isMiaoliCity(address) &&

            normalize(getRoad(address)) ===
                normalize(road) &&

            normalize(address.house_number) ===
                normalize(number)
        );
    });

    if (!exact) {

        throw new Error(
            "找不到可確認的門牌：" +
            road + number + "號。" +
            "請更換門牌或使用地圖繪製功能。"
        );
    }

    return [
        Number(exact.lat),
        Number(exact.lon)
    ];
}

// ==========================================
// 4. 地圖繪製功能
// ==========================================

let drawingMode = false;
let pointerDown = false;

let drawPoints = [];
let drawLine = null;

let busy = false;

const mapElement = $("map");

function setDrawingMode(enabled) {

    drawingMode = enabled;

    $("drawBtn").classList.toggle(
        "active", enabled
    );

    mapElement.classList.toggle(
        "drawing", enabled
    );

    if (enabled) {

        map.dragging.disable();
        map.touchZoom.disable();
        map.doubleClickZoom.disable();

    } else {

        map.dragging.enable();
        map.touchZoom.enable();
        map.doubleClickZoom.enable();
    }
}

function clearDrawing() {

    drawingLayer.clearLayers();

    drawPoints = [];
    drawLine = null;
    identifiedDrawing = null;
    pointerDown = false;

    setDrawingMode(false);

    $("identifyBtn").disabled = true;

    $("drawHint").textContent =
        "可使用滑鼠或觸控在地圖上繪製路段。";
}

$("drawBtn").addEventListener("click", () => {

    if (busy) return;

    clearDrawing();

    setDrawingMode(true);

    $("drawHint").textContent =
        "按住滑鼠左鍵，沿著要通報的道路畫線。";
});

function eventToPoint(event) {

    const rect =
        mapElement.getBoundingClientRect();

    const point = map.containerPointToLatLng([
        event.clientX - rect.left - mapElement.clientLeft,
        event.clientY - rect.top - mapElement.clientTop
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
                weight: 7,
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

        if (map.distance(previous, point) < 3) {
            return;
        }

        drawPoints.push(point);

        drawLine.setLatLngs(drawPoints);
    }
);

function finishDrawing(event) {

    if (!pointerDown) return;

    pointerDown = false;

    if (mapElement.hasPointerCapture(event.pointerId)) {

        mapElement.releasePointerCapture(
            event.pointerId
        );
    }

    setDrawingMode(false);

    if (drawPoints.length < 2) {

        clearDrawing();

        $("drawHint").textContent =
            "繪製距離太短，請重新畫線。";

        return;
    }

    $("identifyBtn").disabled = false;

    $("drawHint").textContent =
        "繪製完成，請點擊「辨識繪製區間」。";
}

mapElement.addEventListener(
    "pointerup", finishDrawing
);

mapElement.addEventListener(
    "pointercancel", finishDrawing
);

$("cancelDrawBtn").addEventListener("click", () => {

    if (!busy) clearDrawing();
});

// ==========================================
// 5. 反向地址辨識
// ==========================================

async function reverseAddress(point) {

    const result = await requestAddress(
        "/reverse",
        {
            lat: point[0],
            lon: point[1],
            format: "jsonv2",
            addressdetails: 1,
            zoom: 18,
            "accept-language": "zh-TW"
        }
    );

    if (result.error || !result.address) {

        throw new Error("無法辨識該位置的地址。");
    }

    return result.address;
}

$("identifyBtn").addEventListener(
    "click",
    async () => {

        if (busy || drawPoints.length < 2) return;

        busy = true;

        $("identifyBtn").disabled = true;
        $("submitBtn").disabled = true;

        $("drawHint").textContent =
            "正在辨識道路及門牌，請稍候……";

        try {

            const start = drawPoints[0];

            const end =
                drawPoints[drawPoints.length - 1];

            const addressA =
                await reverseAddress(start);

            const addressB =
                await reverseAddress(end);

            const roadA = getRoad(addressA);
            const roadB = getRoad(addressB);

            if (
                !isMiaoliCity(addressA) ||
                !isMiaoliCity(addressB) ||
                roadA !== roadB ||
                !roadNames.includes(roadA)
            ) {

                throw new Error(
                    "兩端無法辨識為同一條支援道路，" +
                    "請重新繪製或手動選擇道路。"
                );
            }

            if (
                !addressA.house_number ||
                !addressB.house_number
            ) {

                throw new Error(
                    "已辨識道路，但缺少門牌資料，" +
                    "請手動填寫門牌。"
                );
            }

            $("road").value = roadA;

            updateNumberOptions();

            $("startNumber").value =
                normalize(addressA.house_number);

            $("endNumber").value =
                normalize(addressB.house_number);

            identifiedDrawing = {
                road: roadA,

                startNumber: $("startNumber").value,

                endNumber: $("endNumber").value,

                points: drawPoints.map(p => [...p])
            };

            $("drawHint").textContent =
                "辨識結果：" + roadA + " " +
                $("startNumber").value + "號 至 " +
                $("endNumber").value + "號。" +
                "請確認地址是否正確，再送出通報。";

        } catch (error) {

            identifiedDrawing = null;

            $("drawHint").textContent =
                error.message;

        } finally {

            busy = false;

            $("identifyBtn").disabled = false;
            $("submitBtn").disabled = false;
        }
    }
);

// ==========================================
// 6. 讀取及儲存通報資料
// ==========================================

let reports = [];

try {

    reports = JSON.parse(
        localStorage.getItem("miaoliReportsV2") || "[]"
    );

    if (!Array.isArray(reports)) {

        reports = [];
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

        $("status").textContent =
            "通報已建立，但瀏覽器無法永久儲存資料。";

        return false;
    }
}

// ==========================================
// 7. 送出路況通報
// ==========================================

$("reportForm").addEventListener(
    "submit",
    async event => {

        event.preventDefault();

        if (busy) return;

        const road = $("road").value;

        const startNumber =
            normalize($("startNumber").value);

        const endNumber =
            normalize($("endNumber").value);

        const type = $("type").value;

        const description =
            $("description").value.trim();

        if (
            !roadNames.includes(road) ||
            !startNumber ||
            !endNumber ||
            !colors[type]
        ) {

            alert("請完整填寫道路及門牌區間。");

            return;
        }

        const numberPattern = /^\d+(?:[-之]\d+)?$/;

        if (
            !numberPattern.test(startNumber) ||
            !numberPattern.test(endNumber)
        ) {

            alert("請輸入有效門牌，例如 100 或 100之1。");

            return;
        }

        busy = true;

        $("submitBtn").disabled = true;

        $("submitBtn").textContent =
            "正在確認地址……";

        $("status").textContent =
            "正在查詢起始及結束門牌位置。";

        try {

            // 確認兩端門牌的實際座標

            const start =
                await findAddress(road, startNumber);

            const end =
                await findAddress(road, endNumber);

            let points = [start, end];

            let mode = "門牌區間示意連線";

            // 若使用繪製功能，保留使用者的畫線

            if (
                identifiedDrawing &&
                identifiedDrawing.road === road &&
                identifiedDrawing.startNumber === startNumber &&
                identifiedDrawing.endNumber === endNumber
            ) {

                points = identifiedDrawing.points;

                mode = "使用者繪製路段";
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
                L.latLngBounds([...points, start, end]),
                {
                    padding: [50, 50],
                    maxZoom: 17
                }
            );

            clearDrawing();

            $("reportForm").reset();

            updateNumberOptions();

            if (saved) {

                $("status").textContent =
                    "路況通報成功！";
            }

        } catch (error) {

            $("status").textContent =
                error.message;

            alert(error.message);

        } finally {

            busy = false;

            $("submitBtn").disabled = false;

            $("submitBtn").textContent =
                "送出通報";
        }
    }
);

// ==========================================
// 8. 地圖標記及區間呈現
// ==========================================

function reportTitle(report) {

    return report.road + " " +
           report.startNumber + "號 至 " +
           report.endNumber + "號";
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

    reports.forEach(report => {

        const color =
            colors[report.type] || "#2563eb";

        // 建立區間連線

        const line = L.polyline(
            report.points,
            {
                color: color,

                weight: 7,

                opacity: 0.85,

                dashArray:
                    report.mode === "門牌區間示意連線"
                    ? "10, 8"
                    : null
            }
        ).addTo(reportLayer);

        line.bindPopup(createPopup(report));

        // 起始及結束門牌標記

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
                    ? "起點：" + report.startNumber + "號"
                    : "終點：" + report.endNumber + "號";

                marker.bindTooltip(label);

                marker.bindPopup(createPopup(report));
            }
        );

        // 建立下方通報列表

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

        info.addEventListener("click", () => {

            map.fitBounds(
                L.latLngBounds([
                    ...report.points,
                    report.start,
                    report.end
                ]),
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

        deleteButton.addEventListener("click", () => {

            reports = reports.filter(
                item => item.id !== report.id
            );

            saveReports();

            renderReports();
        });

        item.append(tag, info, deleteButton);

        list.appendChild(item);
    });
}

// ==========================================
// 9. 清除全部通報
// ==========================================

$("clearBtn").addEventListener("click", () => {

    if (confirm("確定清除全部通報紀錄？")) {

        reports = [];

        saveReports();

        renderReports();
    }
});

// ==========================================
// 10. 初始化
// ==========================================

updateNumberOptions();

renderReports();
