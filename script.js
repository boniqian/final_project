
// ==========================================
// 苗栗路況通 5.0
// 網頁、地圖與 Python 整合
// ==========================================

const $ = id => document.getElementById(id);

const roads = [
    '中正路',
    '中山路',
    '民族路',
    '復興路',
    '恭敬路',
    '新東街',
    '至公路'
];

const colors = {
    '道路施工': '#e88b13',
    '交通事故': '#e53935',
    '交通阻塞': '#a855f7',
    '道路封閉': '#333333',
    '其他路況': '#2563eb'
};

const center = [24.55, 120.818];

// ==========================================
// 1. 建立 OpenStreetMap 地圖
// ==========================================

const map = L.map('map').setView(center, 15);

L.tileLayer(
    'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
    {
        maxZoom: 19,

        attribution:
            '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
    }
).addTo(map);

const layer = L.layerGroup().addTo(map);

const draft = L.layerGroup().addTo(map);

// ==========================================
// 2. 建立基本變數
// ==========================================

let addresses = {};

let points = [];

let drawing = false;

let down = false;

let line;

let py;

let dispatch;

let ready = false;

const key = 'miaoliReportsV2';

// ==========================================
// 3. 道路及門牌選單
// ==========================================

function option(select, value, text) {

    select.add(
        new Option(text, value)
    );
}

roads.forEach(road => {

    option(
        $('road'),
        road,
        road
    );
});

function numbers() {

    const road = $('road').value;

    const rows = addresses[road] || [];

    for (const id of ['start', 'end']) {

        const select = $(id);

        select.replaceChildren();

        option(
            select,
            '',
            id === 'start'
                ? '起始門牌'
                : '結束門牌'
        );

        const sorted = rows.slice().sort(
            (a, b) =>
                String(a.number).localeCompare(
                    String(b.number),
                    'zh-TW',
                    { numeric: true }
                )
        );

        for (const address of sorted) {

            option(
                select,
                String(address.number),
                address.number + '號'
            );
        }

        if (points.length >= 2) {

            option(
                select,
                '門牌不明',
                '門牌不明'
            );
        }

        select.disabled =
            !road ||
            (!rows.length && points.length < 2);

        if (points.length >= 2) {

            select.value = '門牌不明';
        }
    }

    if (!road) {

        $('hint').textContent =
            '請先選擇道路';

    } else if (rows.length) {

        $('hint').textContent =
            `已收錄 ${rows.length} 筆門牌`;

    } else {

        $('hint').textContent =
            '尚無已確認門牌，請使用畫線通報';
    }
}

$('road').onchange = numbers;

numbers();

// ==========================================
// 4. 地圖繪製模式
// ==========================================

function mode(on) {

    drawing = on;

    $('map').classList.toggle(
        'drawing',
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
}

function clearDraft() {

    down = false;

    points = [];

    draft.clearLayers();

    mode(false);

    numbers();

    $('drawHint').textContent =
        '沿道路畫線後可直接通報。';
}

$('draw').onclick = () => {

    clearDraft();

    mode(true);

    $('drawHint').textContent =
        '按住滑鼠或手指沿道路畫線';
};

$('cancel').onclick = clearDraft;

$('reset').onclick = () => {

    map.setView(center, 15);
};

// ==========================================
// 5. 取得使用者繪製座標
// ==========================================

const el = $('map');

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

    'pointerdown',

    event => {

        if (
            !drawing ||
            down ||
            event.button !== 0 ||
            event.target.closest('.leaflet-control')
        ) {

            return;
        }

        event.preventDefault();

        event.stopPropagation();

        down = true;

        el.setPointerCapture(
            event.pointerId
        );

        points = [point(event)];

        line = L.polyline(

            points,

            {
                color: '#ffb900',
                weight: 7
            }

        ).addTo(draft);
    },

    true
);

// 持續畫線

el.addEventListener(

    'pointermove',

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

    'pointerup',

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

        mode(false);

        if (points.length < 2) {

            clearDraft();

            return;
        }

        line.setLatLngs(points);

        identify();
    }
);

el.addEventListener(

    'pointercancel',

    () => {

        if (down) {

            clearDraft();
        }
    }
);

// ==========================================
// 6. 比對附近門牌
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

        d: distance
    };
}

// 自動辨識繪製區間

function identify() {

    let best = null;

    for (const road of roads) {

        const rows = addresses[road] || [];

        const a = nearest(
            points[0],
            rows
        );

        const b = nearest(
            points.at(-1),
            rows
        );

        if (

            a.d <= 40 &&

            b.d <= 40 &&

            (
                !best ||
                a.d + b.d < best.score
            )
        ) {

            best = {

                road,

                a: a.best,

                b: b.best,

                score: a.d + b.d
            };
        }
    }

    if (best) {

        $('road').value = best.road;

        numbers();

        $('start').value =
            String(best.a.number);

        $('end').value =
            String(best.b.number);

        $('drawHint').textContent =
            '已推估附近門牌，請確認後送出';

    } else {

        numbers();

        $('drawHint').textContent =
            '畫線已保留；無法辨識門牌，' +
            '請選擇道路後直接通報';
    }
}

// ==========================================
// 7. 呈現 Python 回傳的通報資料
// ==========================================

function render(result) {

    layer.clearLayers();

    $('list').replaceChildren();

    // 顯示組員二統計的資料

    $('stats').textContent =

        `共 ${result.summary.total} 筆｜` +

        Object.entries(result.summary.types)
            .map(
                ([k, v]) => `${k} ${v} 筆`
            )
            .join('、');

    if (result.reports.length === 0) {

        $('list').textContent =
            '目前沒有路況通報';
    }

    for (const report of result.reports) {

        const color =
            colors[report.type] || '#2563eb';

        // 繪製異常道路區間

        const roadLine = L.polyline(

            report.points,

            {

                color,

                weight: 7,

                dashArray:
                    String(report.mode || '')
                        .includes('直線')
                        ? '8 8'
                        : null
            }

        ).addTo(layer);

        const title =

            `${report.road} ` +

            `${report.startNumber} 至 ` +

            `${report.endNumber}｜` +

            `${report.type}`;

        // 建立地圖資訊視窗

        const popup =
            document.createElement('div');

        popup.textContent =

            title + '｜' +

            report.description;

        roadLine.bindPopup(popup);

        // 建立起點與終點標記

        for (
            const p of [
                report.points[0],
                report.points.at(-1)
            ]
        ) {

            const marker = L.circleMarker(

                p,

                {

                    radius: 7,

                    color: 'white',

                    fillColor: color,

                    fillOpacity: 1
                }

            ).addTo(layer);

            const info =
                document.createElement('div');

            info.textContent = title;

            marker.bindPopup(info);
        }

        // 建立通報列表

        const item =
            document.createElement('div');

        item.className = 'record';

        const text =
            document.createElement('p');

        text.textContent =

            title + '｜' +

            report.description + '｜' +

            report.time + '｜' +

            report.mode;

        // 定位按鈕

        const locate =
            document.createElement('button');

        locate.textContent = '定位';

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

        const del =
            document.createElement('button');

        del.textContent = '刪除';

        del.onclick = () => {

            call({

                action: 'delete',

                id: report.id
            });
        };

        item.append(
            text,
            locate,
            del
        );

        $('list').append(item);
    }
}

// ==========================================
// 8. 呼叫 Python main.py
// ==========================================

function call(request) {

    if (!dispatch) {

        return false;
    }

    try {

        const result = JSON.parse(

            dispatch(

                JSON.stringify(request)
            )
        );

        if (!result.ok) {

            throw Error(result.error);
        }

        // 顯示 Python 處理結果

        render(result);

        // 永久保存至瀏覽器

        try {

            localStorage.setItem(

                key,

                JSON.stringify(result.reports)
            );

            $('status').textContent =
                'Python 處理成功';

        } catch {

            $('status').textContent =
                '處理成功，但無法保存至瀏覽器';
        }

        return true;

    } catch (error) {

        $('status').textContent =
            error.message;

        return false;
    }
}

// ==========================================
// 9. 接收網頁通報
// ==========================================

$('form').onsubmit = event => {

    event.preventDefault();

    if (!ready || drawing || down) {

        return;
    }

    const data = {

        road: $('road').value,

        type: $('type').value,

        startNumber: $('start').value,

        endNumber: $('end').value,

        description:
            $('description').value.trim(),

        points
    };

    // 將資料傳送給 main.py
    // main.py 再呼叫 U1358020.py

    const success = call({

        action: 'submit',

        data
    });

    if (success) {

        clearDraft();

        $('form').reset();

        numbers();
    }
};

// ==========================================
// 10. 清除全部通報
// ==========================================

$('clear').onclick = () => {

    if (confirm('確定清除全部通報？')) {

        call({

            action: 'clear'
        });
    }
};

// ==========================================
// 11. 讀取 GitHub 檔案
// ==========================================

async function fetchFile(name) {

    const controller = new AbortController();

    const timer = setTimeout(
        () => controller.abort(),
        10000
    );

    try {

        const response = await fetch(

            './' + name + '?v=50',

            {
                signal: controller.signal
            }
        );

        if (!response.ok) {

            throw Error(
                '無法載入 ' + name
            );
        }

        return await response.text();

    } finally {

        clearTimeout(timer);
    }
}

// ==========================================
// 12. 啟動瀏覽器 Python 環境
// ==========================================

async function init() {

    try {

        if (
            typeof loadPyodide !== 'function'
        ) {

            throw Error(
                'Python 載入器無法使用'
            );
        }

        // 讀取門牌資料庫

        try {

            addresses = JSON.parse(

                await fetchFile(
                    'addresses.json'
                )
            );

        } catch {

            addresses = {};
        }

        numbers();

        // 啟動 Python

        $('status').textContent =
            '正在啟動 Python 執行環境……';

        py = await loadPyodide();

        // 載入四份 Python 程式

        const files = [

            'database.py',

            'U1358020.py',

            'U1358025.py',

            'main.py'
        ];

        for (const name of files) {

            py.FS.writeFile(

                name,

                await fetchFile(name)
            );
        }

        // 執行 main.py

        py.runPython(

            'import sys\n' +

            'sys.path.insert(0, ".")\n' +

            'import main'
        );

        dispatch = py.runPython(
            'main.dispatch'
        );

        // 還原瀏覽器儲存的通報

        let reports = [];

        try {

            reports = JSON.parse(

                localStorage.getItem(key) ||
                '[]'

            ).filter(

                r =>
                    Array.isArray(r.points) &&
                    r.points.length >= 2
            );

        } catch {

            reports = [];
        }

        // 初始化 Python 資料庫

        const success = call({

            action: 'init',

            reports,

            addresses
        });

        if (!success) {

            throw Error(
                'Python 初始化失敗'
            );
        }

        ready = true;

        $('submit').disabled = false;

        $('clear').disabled = false;

        $('status').textContent =
            'Python 已啟動，可以開始通報';

    } catch (error) {

        $('status').textContent =

            '啟動失敗：' +

            error.message +

            '，請重新整理';
    }
}

// ==========================================
// 13. 網頁初始化
// ==========================================

window.addEventListener(

    'resize',

    () => map.invalidateSize()
);

setTimeout(

    () => map.invalidateSize(),

    500
);

init();
