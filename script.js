
// ==========================================
// 苗栗路況通 5.1
// Python 整合 + 道路自動辨識
// ==========================================

const $ = id => document.getElementById(id);

const roads = [
    "中正路",
    "中山路",
    "民族路",
    "復興路",
    "恭敬路",
    "新東街",
    "至公路"
];

const colors = {
    "道路施工": "#e88b13",
    "交通事故": "#e53935",
    "交通阻塞": "#a855f7",
    "道路封閉": "#333333",
    "其他路況": "#2563eb"
};

const center = [24.55, 120.818];

const storageKey = "miaoliReportsV2";

// ==========================================
// 1. 建立 OpenStreetMap 地圖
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

const layer = L.layerGroup().addTo(map);

const draft = L.layerGroup().addTo(map);

// ==========================================
// 2. 基本變數
// ==========================================

let addresses = {};

let points = [];

let drawing = false;

let down = false;

let line = null;

let py = null;

let dispatch = null;

let ready = false;

let identifying = false;

let drawingVersion = 0;

let detectedRoad = "";

let detectedStart = "";

let detectedEnd = "";

let lastRequest = 0;

let reverseQueue = Promise.resolve();

const reverseCache = new Map();

const sleep = ms =>
    new Promise(resolve => setTimeout(resolve, ms));

// ==========================================
// 3. 道路及門牌選單
// ==========================================

function option(select, value, text) {

    select.add(new Option(text, value));
}

roads.forEach(road => {

    option(
        $("road"),
        road,
        road
    );
});

function getAddresses(road) {

    const rows = addresses[road];

    if (!Array.isArray(rows)) {

        return [];
    }

    return rows.filter(a =>

        a.number != null &&

        Number.isFinite(a.lat) &&

        Number.isFinite(a.lng)
    );
}

function formatNumber(number) {

    if (!number || number === "門牌不明") {

        return "門牌不明";
    }

    return String(number).endsWith("號")

        ? String(number)

        : String(number) + "號";
}

function numbers() {

    const road = $("road").value;

    const rows = getAddresses(road);

    const sorted = rows.slice().sort(

        (a, b) =>

            String(a.number).localeCompare(

                String(b.number),

                "zh-TW",

                { numeric: true }
            )
    );

    for (const id of ["start", "end"]) {

        const select = $(id);

        select.replaceChildren();

        option(

            select,

            "",

            id === "start"

                ? "起始門牌"

                : "結束門牌"
        );

        for (const address of sorted) {

            option(

                select,

                String(address.number),

                formatNumber(address.number)
            );
        }

        // 畫線後允許使用辨識出的門牌

        if (points.length >= 2) {

            option(

                select,

                "門牌不明",

                "門牌不明"
            );

            const detected =

                id === "start"

                    ? detectedStart

                    : detectedEnd;

            if (

                detected &&

                road === detectedRoad

            ) {

                const exists = Array.from(

                    select.options

                ).some(o => o.value === detected);

                if (!exists) {

                    option(

                        select,

                        detected,

                        formatNumber(detected)
                        + "（附近門牌）"
                    );
                }

                select.value = detected;

            } else {

                select.value = "門牌不明";
            }
        }

        select.disabled =

            !road ||

            (
                rows.length === 0 &&
                points.length < 2
            );
    }

    if (!road) {

        $("hint").textContent =
            "請先選擇道路，或使用地圖繪製。";

    } else if (rows.length > 0) {

        $("hint").textContent =

            `已收錄 ${rows.length} 筆門牌。`;

    } else if (points.length >= 2) {

        $("hint").textContent =

            "使用繪製座標及附近門牌進行通報。";

    } else {

        $("hint").textContent =

            "尚無本地門牌資料，請使用地圖繪製。";
    }
}

$("road").onchange = numbers;

numbers();

// ==========================================
// 4. 更新按鈕狀態
// ==========================================

function updateButtons() {

    $("submit").disabled =

        !ready ||

        drawing ||

        down ||

        identifying;

    $("identify").disabled =

        points.length < 2 ||

        drawing ||

        identifying;

    $("clear").disabled = !ready;
}

// ==========================================
// 5. 地圖繪製模式
// ==========================================

function mode(on) {

    drawing = on;

    $("map").classList.toggle(

        "drawing",

        on
    );

    const handlers = [

        map.dragging,

        map.touchZoom,

        map.scrollWheelZoom,

        map.doubleClickZoom
    ];

    for (const handler of handlers) {

        if (on) {

            handler.disable();

        } else {

            handler.enable();
        }
    }

    updateButtons();
}

function clearDraft() {

    drawingVersion++;

    identifying = false;

    down = false;

    points = [];

    line = null;

    detectedRoad = "";

    detectedStart = "";

    detectedEnd = "";

    draft.clearLayers();

    mode(false);

    numbers();

    $("drawHint").textContent =

        "沿道路畫線後將自動辨識道路及附近門牌。";

    updateButtons();
}

$("draw").onclick = () => {

    clearDraft();

    mode(true);

    $("drawHint").textContent =

        "請按住滑鼠或手指，沿著道路畫線。";
};

$("cancel").onclick = clearDraft;

$("reset").onclick = () => {

    map.setView(center, 15);
};

// ==========================================
// 6. 取得使用者繪製的地圖座標
// ==========================================

const el = $("map");

function point(event) {

    const rect = el.getBoundingClientRect();

    const p = map.containerPointToLatLng([

        event.clientX -

            rect.left -

            el.clientLeft,

        event.clientY -

            rect.top -

            el.clientTop
    ]);

    return [p.lat, p.lng];
}

// 開始畫線

el.addEventListener(

    "pointerdown",

    event => {

        if (

            !drawing ||

            down ||

            event.button !== 0 ||

            event.target.closest(".leaflet-control")

        ) {

            return;
        }

        event.preventDefault();

        event.stopPropagation();

        down = true;

        el.setPointerCapture(event.pointerId);

        points = [point(event)];

        line = L.polyline(

            points,

            {

                color: "#ffb900",

                weight: 7,

                opacity: 0.95
            }

        ).addTo(draft);

        updateButtons();
    },

    true
);

// 持續畫線

el.addEventListener(

    "pointermove",

    event => {

        if (!down) return;

        event.preventDefault();

        const p = point(event);

        if (

            map.distance(

                points.at(-1),

                p

            ) >= 2

        ) {

            points.push(p);

            line.setLatLngs(points);
        }
    }
);

// 完成畫線

el.addEventListener(

    "pointerup",

    event => {

        if (!down) return;

        down = false;

        const p = point(event);

        if (

            map.distance(

                points.at(-1),

                p

            ) >= 2

        ) {

            points.push(p);
        }

        if (

            el.hasPointerCapture(event.pointerId)

        ) {

            el.releasePointerCapture(event.pointerId);
        }

        mode(false);

        if (points.length < 2) {

            clearDraft();

            $("drawHint").textContent =

                "繪製距離太短，請重新畫線。";

            return;
        }

        line.setLatLngs(points);

        numbers();

        updateButtons();

        // 畫線完成後自動辨識

        identify();
    }
);

el.addEventListener(

    "pointercancel",

    () => {

        if (down) {

            clearDraft();
        }
    }
);

// ==========================================
// 7. 本地門牌座標比對
// ==========================================

function nearest(p, rows) {

    let best = null;

    let distance = Infinity;

    for (const address of rows) {

        const d = map.distance(

            p,

            [address.lat, address.lng]
        );

        if (d < distance) {

            distance = d;

            best = address;
        }
    }

    return {

        best,

        distance
    };
}

function identifyLocal(start, end) {

    let best = null;

    for (const road of roads) {

        const rows = getAddresses(road);

        const a = nearest(start, rows);

        const b = nearest(end, rows);

        if (

            a.best &&

            b.best &&

            a.distance <= 40 &&

            b.distance <= 40

        ) {

            const score =

                a.distance + b.distance;

            if (!best || score < best.score) {

                best = {

                    road,

                    start: String(a.best.number),

                    end: String(b.best.number),

                    score
                };
            }
        }
    }

    return best;
}

// ==========================================
// 8. 網路查詢逾時機制
// ==========================================

async function fetchWithTimeout(

    url,

    timeout = 8000

) {

    const controller = new AbortController();

    const timer = setTimeout(

        () => controller.abort(),

        timeout
    );

    try {

        const response = await fetch(

            url,

            {

                signal: controller.signal
            }
        );

        if (!response.ok) {

            throw new Error(

                "HTTP " + response.status
            );
        }

        return await response.text();

    } finally {

        clearTimeout(timer);
    }
}

// ==========================================
// 9. Nominatim 反向地理編碼
// 經緯度轉換為附近地址
// ==========================================

async function reverseGeocode(p) {

    const cacheKey =

        p[0].toFixed(5) + "," +

        p[1].toFixed(5);

    // 優先使用之前的查詢結果

    if (reverseCache.has(cacheKey)) {

        return reverseCache.get(cacheKey);
    }

    const task = reverseQueue.then(async () => {

        if (reverseCache.has(cacheKey)) {

            return reverseCache.get(cacheKey);
        }

        // 避免短時間內連續大量查詢

        const wait = Math.max(

            0,

            1100 - (Date.now() - lastRequest)
        );

        await sleep(wait);

        lastRequest = Date.now();

        const params = new URLSearchParams({

            format: "jsonv2",

            lat: String(p[0]),

            lon: String(p[1]),

            zoom: "18",

            addressdetails: "1",

            "accept-language": "zh-TW"
        });

        const url =

            "https://nominatim.openstreetmap.org/reverse?"

            + params.toString();

        try {

            const raw = await fetchWithTimeout(

                url,

                8000
            );

            const result = JSON.parse(raw);

            if (result.error || !result.address) {

                return null;
            }

            const address = result.address;

            const road =

                address.road ||

                address.pedestrian ||

                address.residential ||

                address.street ||

                "";

            const number = String(

                address.house_number || ""

            ).replace(/號$/, "");

            const data = {

                road,

                number,

                displayName:

                    result.display_name || ""
            };

            reverseCache.set(cacheKey, data);

            return data;

        } catch (error) {

            console.warn(

                "地址辨識失敗：",

                error
            );

            return null;
        }
    });

    reverseQueue = task.catch(() => null);

    return task;
}

// ==========================================
// 10. 確認道路名稱
// ==========================================

function matchRoad(data) {

    if (!data) return "";

    const text = String(

        data.road || ""

    ).trim();

    // 避免把巷弄直接誤認成主要道路

    return roads.find(

        road => text === road

    ) || "";
}

// ==========================================
// 11. 自動辨識道路及門牌
// ==========================================

async function identify() {

    if (

        points.length < 2 ||

        identifying

    ) {

        return;
    }

    const version = drawingVersion;

    const startPoint = [...points[0]];

    const endPoint = [...points.at(-1)];

    const middlePoint = [

        ...points[Math.floor(points.length / 2)]
    ];

    identifying = true;

    detectedRoad = "";

    detectedStart = "";

    detectedEnd = "";

    numbers();

    updateButtons();

    $("drawHint").textContent =

        "正在辨識道路及附近門牌……";

    try {

        // A. 優先使用本地門牌資料

        const local = identifyLocal(

            startPoint,

            endPoint
        );

        if (local) {

            if (version !== drawingVersion) {

                return;
            }

            detectedRoad = local.road;

            detectedStart = local.start;

            detectedEnd = local.end;

            $("road").value = detectedRoad;

            numbers();

            $("drawHint").textContent =

                `附近門牌：${detectedRoad} ` +

                `${formatNumber(detectedStart)} 至 ` +

                `${formatNumber(detectedEnd)}，請確認。`;

            return;
        }

        // B. 本地找不到時，使用線上辨識

        $("drawHint").textContent =

            "正在辨識起始位置……";

        const a = await reverseGeocode(

            startPoint
        );

        if (version !== drawingVersion) {

            return;
        }

        $("drawHint").textContent =

            "正在辨識結束位置……";

        const b = await reverseGeocode(

            endPoint
        );

        if (version !== drawingVersion) {

            return;
        }

        const roadA = matchRoad(a);

        const roadB = matchRoad(b);

        let road = "";

        // 起點與終點辨識結果相同

        if (roadA && roadA === roadB) {

            road = roadA;

        } else {

            // 路口可能辨識到其他道路
            // 再查詢繪製路線的中間位置

            $("drawHint").textContent =

                "正在確認道路名稱……";

            const middle = await reverseGeocode(

                middlePoint
            );

            if (version !== drawingVersion) {

                return;
            }

            road = matchRoad(middle);

            // 中間位置沒有結果時，
            // 使用唯一可確認的端點道路

            if (!road) {

                if (roadA && !roadB) {

                    road = roadA;

                } else if (roadB && !roadA) {

                    road = roadB;
                }
            }
        }

        if (!road) {

            numbers();

            $("drawHint").textContent =

                "畫線已保留，但無法確認道路。" +

                "請手動選擇道路後通報。";

            return;
        }

        detectedRoad = road;

        // 只採用相同道路的附近門牌
        // 避免把其他道路門牌填入

        detectedStart =

            roadA === road && a.number

                ? a.number

                : "";

        detectedEnd =

            roadB === road && b.number

                ? b.number

                : "";

        // 本地資料作為門牌補充

        const rows = getAddresses(road);

        if (!detectedStart) {

            const near = nearest(

                startPoint,

                rows
            );

            if (near.best && near.distance <= 40) {

                detectedStart = String(

                    near.best.number
                );
            }
        }

        if (!detectedEnd) {

            const near = nearest(

                endPoint,

                rows
            );

            if (near.best && near.distance <= 40) {

                detectedEnd = String(

                    near.best.number
                );
            }
        }

        // 自動填入通報表單

        $("road").value = detectedRoad;

        numbers();

        $("drawHint").textContent =

            `推估道路：${detectedRoad}｜` +

            `起點：${formatNumber(detectedStart)}｜` +

            `終點：${formatNumber(detectedEnd)}。` +

            "請確認後送出通報。";

    } catch (error) {

        if (version === drawingVersion) {

            $("drawHint").textContent =

                "辨識失敗，繪製路段仍已保留。" +

                "請手動選擇道路後通報。";
        }

        console.error(error);

    } finally {

        if (version === drawingVersion) {

            identifying = false;

            updateButtons();
        }
    }
}

// 手動重新辨識按鈕

$("identify").onclick = identify;

// ==========================================
// 12. 顯示 Python 回傳的通報紀錄
// ==========================================

function render(result) {

    layer.clearLayers();

    $("list").replaceChildren();

    const summary = result.summary;

    $("stats").textContent =

        `共 ${summary.total} 筆｜` +

        Object.entries(summary.types)

            .map(

                ([k, v]) => `${k} ${v} 筆`

            ).join("、");

    if (result.reports.length === 0) {

        $("list").textContent =

            "目前沒有路況通報";
    }

    for (const report of result.reports) {

        if (

            !Array.isArray(report.points) ||

            report.points.length < 2

        ) {

            continue;
        }

        const color =

            colors[report.type] || "#2563eb";

        const roadLine = L.polyline(

            report.points,

            {

                color,

                weight: 7,

                opacity: 0.9,

                dashArray:

                    String(report.mode || "")

                        .includes("直線")

                        ? "8 8"

                        : null
            }

        ).addTo(layer);

        const title =

            `${report.road} ` +

            `${formatNumber(report.startNumber)} 至 ` +

            `${formatNumber(report.endNumber)}｜` +

            `${report.type}`;

        // 地圖資訊視窗

        const popup = document.createElement("div");

        const heading = document.createElement("strong");

        heading.textContent = title;

        const description = document.createElement("p");

        description.textContent = report.description;

        const time = document.createElement("small");

        time.textContent = report.time;

        popup.append(

            heading,

            description,

            time
        );

        roadLine.bindPopup(popup);

        // 起點及終點標記

        for (const p of [

            report.points[0],

            report.points.at(-1)

        ]) {

            const marker = L.circleMarker(

                p,

                {

                    radius: 7,

                    color: "white",

                    weight: 2,

                    fillColor: color,

                    fillOpacity: 1
                }

            ).addTo(layer);

            const info =

                document.createElement("div");

            info.textContent = title;

            marker.bindPopup(info);
        }

        // 通報列表

        const item = document.createElement("div");

        item.className = "record";

        const text = document.createElement("p");

        text.textContent =

            title + "｜" +

            report.description + "｜" +

            report.time + "｜" +

            (report.mode || "");

        // 定位按鈕

        const locate = document.createElement("button");

        locate.textContent = "定位";

        locate.onclick = () => {

            map.fitBounds(

                roadLine.getBounds(),

                {

                    maxZoom: 17,

                    padding: [30, 30]
                }
            );

            roadLine.openPopup();
        };

        // 刪除按鈕

        const del = document.createElement("button");

        del.textContent = "刪除";

        del.onclick = () => {

            call({

                action: "delete",

                id: report.id
            });
        };

        item.append(

            text,

            locate,

            del
        );

        $("list").append(item);
    }
}

// ==========================================
// 13. 呼叫 Python main.py
// ==========================================

function call(request) {

    if (!dispatch) {

        $("status").textContent =

            "Python 尚未完成啟動。";

        return false;
    }

    try {

        const result = JSON.parse(

            dispatch(

                JSON.stringify(request)
            )
        );

        if (!result.ok) {

            throw new Error(result.error);
        }

        // 顯示 U1358025.py 彙整後的資料

        render(result);

        // 保存 Python 資料庫內容

        try {

            localStorage.setItem(

                storageKey,

                JSON.stringify(result.reports)
            );

            $("status").textContent =

                "Python 處理成功";

        } catch {

            $("status").textContent =

                "處理成功，但無法保存至瀏覽器。";
        }

        return true;

    } catch (error) {

        $("status").textContent =

            error.message;

        return false;
    }
}

// ==========================================
// 14. 送出路況通報
// ==========================================

$("form").onsubmit = event => {

    event.preventDefault();

    if (!ready) {

        $("status").textContent =

            "請等待 Python 完成啟動。";

        return;
    }

    if (drawing || down || identifying) {

        return;
    }

    const road = $("road").value;

    if (!roads.includes(road)) {

        $("status").textContent =

            "請先選擇道路名稱。";

        return;
    }

    const data = {

        road,

        type: $("type").value,

        startNumber: $("start").value,

        endNumber: $("end").value,

        description:

            $("description").value.trim(),

        points: points.map(p => [...p])
    };

    // main.py 呼叫 U1358020.py
    // 驗證及建立通報
    // 再由 U1358025.py 彙整資料

    const success = call({

        action: "submit",

        data
    });

    if (success) {

        if (points.length >= 2) {

            map.fitBounds(

                L.latLngBounds(points),

                {

                    maxZoom: 17,

                    padding: [30, 30]
                }
            );
        }

        clearDraft();

        $("form").reset();

        numbers();
    }
};

// ==========================================
// 15. 清除全部通報
// ==========================================

$("clear").onclick = () => {

    if (confirm("確定清除全部通報？")) {

        call({

            action: "clear"
        });
    }
};

// ==========================================
// 16. 讀取 GitHub 專案檔案
// ==========================================

async function fetchFile(name) {

    return fetchWithTimeout(

        "./" + name + "?v=53",

        10000
    );
}

// ==========================================
// 17. Python 啟動逾時機制
// ==========================================

async function startPython() {

    let timer;

    try {

        return await Promise.race([

            loadPyodide({

                indexURL:

                    "https://cdn.jsdelivr.net/pyodide/v0.27.7/full/"
            }),

            new Promise((resolve, reject) => {

                timer = setTimeout(

                    () => reject(

                        new Error("Python 啟動逾時")
                    ),

                    60000
                );
            })

        ]);

    } finally {

        clearTimeout(timer);
    }
}

// ==========================================
// 18. 初始化 Python 執行環境
// ==========================================

async function init() {

    try {

        if (typeof loadPyodide !== "function") {

            throw new Error(

                "Python 載入器無法使用"
            );
        }

        // 讀取本地門牌資料

        $("status").textContent =

            "正在讀取門牌資料庫……";

        try {

            addresses = JSON.parse(

                await fetchFile("addresses.json")
            );

            if (

                !addresses ||

                typeof addresses !== "object"

            ) {

                addresses = {};
            }

        } catch {

            addresses = {};
        }

        numbers();

        // 啟動 Pyodide

        $("status").textContent =

            "正在啟動 Python 執行環境……";

        py = await startPython();

        // 讀取四份 Python 程式

        const files = [

            "database.py",

            "U1358020.py",

            "U1358025.py",

            "main.py"
        ];

        for (const name of files) {

            $("status").textContent =

                "正在載入 " + name + "……";

            py.FS.writeFile(

                name,

                await fetchFile(name)
            );
        }

        // 載入 main.py

        py.runPython(

            'import sys\n' +

            'sys.path.insert(0, ".")\n' +

            'import main'
        );

        dispatch = py.runPython(

            "main.dispatch"
        );

        // 還原瀏覽器中的通報資料

        let reports = [];

        try {

            reports = JSON.parse(

                localStorage.getItem(storageKey)

                || "[]"

            ).filter(

                r =>

                    r &&

                    r.id &&

                    r.type &&

                    Array.isArray(r.points) &&

                    r.points.length >= 2 &&

                    r.points.every(p =>

                        Array.isArray(p) &&

                        p.length === 2 &&

                        p.every(Number.isFinite)
                    )
            );

        } catch {

            reports = [];
        }

        // 初始化 Python 資料庫

        const success = call({

            action: "init",

            reports,

            addresses
        });

        if (!success) {

            throw new Error(

                $("status").textContent
            );
        }

        ready = true;

        updateButtons();

        $("status").textContent =

            "Python 已啟動，可以開始通報";

    } catch (error) {

        ready = false;

        updateButtons();

        $("status").textContent =

            "啟動失敗：" +

            error.message +

            "，請重新整理。";

        console.error(error);
    }
}

// ==========================================
// 19. 網頁初始化
// ==========================================

window.addEventListener(

    "resize",

    () => map.invalidateSize()
);

setTimeout(

    () => map.invalidateSize(),

    500
);

updateButtons();

init();
