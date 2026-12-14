
// =====================================
// 苗栗路況通 - 網頁測試版
// =====================================

// 1. 預設道路座標（測試用）

const roads = {
    "中正路": [24.5480, 120.8170],
    "中山路": [24.5510, 120.8185],
    "恭敬路": [24.5460, 120.8150],
    "新東街": [24.5490, 120.8220],
    "至公路": [24.5570, 120.8150]
};

// 2. 事件顏色設定

const colors = {
    "道路施工": "#e88b13",
    "交通事故": "#e53935",
    "道路封閉": "#333333",
    "其他路況": "#2563eb"
};

// 3. 建立互動式地圖

const map = L.map("map").setView(
    [24.5500, 120.8180], 15
);

// 主要地圖：CARTO

const cartoMap = L.tileLayer(
    "https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}.png",
    {
        maxZoom: 19,
        subdomains: "abcd",
        attribution:
            '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors &copy; <a href="https://carto.com/attributions">CARTO</a>'
    }
);

// 備用地圖：OpenStreetMap

const osmMap = L.tileLayer(
    "https://tile.openstreetmap.org/{z}/{x}/{y}.png",
    {
        maxZoom: 19,
        attribution:
            '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
    }
);

// 地圖自動切換機制

let usingBackup = false;
let tileErrors = 0;

cartoMap.on("tileerror", function() {

    tileErrors++;

    if (tileErrors >= 3 && !usingBackup) {

        usingBackup = true;

        map.removeLayer(cartoMap);
        osmMap.addTo(map);

        console.log("已切換至備用地圖");
    }
});

cartoMap.addTo(map);

// 地圖切換按鈕

L.control.layers({
    "一般地圖": cartoMap,
    "備用地圖": osmMap
}).addTo(map);

// 修正地圖顯示尺寸

window.addEventListener("load", function() {
    setTimeout(function() {
        map.invalidateSize();
    }, 500);
});

window.addEventListener("resize", function() {
    map.invalidateSize();
});

// 建立路況標記圖層

const markerLayer = L.layerGroup().addTo(map);

// 4. 讀取已儲存的通報資料

let reports = [];

try {

    reports = JSON.parse(
        localStorage.getItem("miaoliReports") || "[]"
    );

    if (!Array.isArray(reports)) {
        reports = [];
    }

} catch {

    reports = [];

}

// 儲存通報資料

function saveReports() {

    try {

        localStorage.setItem(
            "miaoliReports",
            JSON.stringify(reports)
        );

    } catch {

        console.log("瀏覽器無法儲存資料");

    }
}

// 5. 接收使用者通報

document.getElementById("reportForm")
    .addEventListener("submit", function(event) {

        event.preventDefault();

        const road =
            document.getElementById("road").value;

        const type =
            document.getElementById("type").value;

        const description =
            document.getElementById("description")
                .value.trim();

        if (!roads[road]) {

            alert("請選擇道路名稱");
            return;

        }

        if (!colors[type]) {

            alert("請選擇事件類型");
            return;

        }

        const report = {

            id: Date.now(),

            road: road,

            type: type,

            description:
                description || "無詳細說明",

            time:
                new Date().toLocaleString("zh-TW"),

            coordinates: roads[road]

        };

        reports.unshift(report);

        saveReports();

        renderReports();

        map.setView(report.coordinates, 16);

        this.reset();

        alert("路況通報成功！");

    });

// 6. 更新地圖及通報列表

function renderReports() {

    const list =
        document.getElementById("reportList");

    list.replaceChildren();

    markerLayer.clearLayers();

    if (reports.length === 0) {

        const empty =
            document.createElement("div");

        empty.className = "empty";

        empty.textContent = "目前沒有路況通報";

        list.appendChild(empty);

        return;

    }

    reports.forEach(function(report) {

        const color =
            colors[report.type] || "#2563eb";

        const coordinates =
            roads[report.road] || report.coordinates;

        if (!Array.isArray(coordinates) ||
            coordinates.length !== 2) {
            return;
        }

        // 建立地圖標記

        const marker = L.circleMarker(
            coordinates,
            {
                radius: 12,
                color: "#ffffff",
                weight: 3,
                fillColor: color,
                fillOpacity: 1
            }
        ).addTo(markerLayer);

        // 地圖標記詳細資訊

        const popup =
            document.createElement("div");

        const popupTitle =
            document.createElement("strong");

        popupTitle.textContent =
            report.road + "｜" + report.type;

        const popupDescription =
            document.createElement("p");

        popupDescription.textContent =
            report.description;

        const popupTime =
            document.createElement("small");

        popupTime.textContent =
            report.time;

        popup.append(
            popupTitle,
            popupDescription,
            popupTime
        );

        marker.bindPopup(popup);

        // 建立通報列表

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

        title.textContent = report.road;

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

        info.style.cursor = "pointer";

        // 點擊通報紀錄定位至地圖

        info.addEventListener(
            "click",
            function() {

                map.setView(coordinates, 16);

                marker.openPopup();

            }
        );

        // 建立刪除按鈕

        const deleteButton =
            document.createElement("button");

        deleteButton.className = "delete-btn";

        deleteButton.textContent = "刪除";

        deleteButton.addEventListener(
            "click",
            function() {

                deleteReport(report.id);

            }
        );

        item.append(
            tag,
            info,
            deleteButton
        );

        list.appendChild(item);

    });

}

// 7. 刪除單筆通報

function deleteReport(id) {

    reports = reports.filter(
        report => report.id !== id
    );

    saveReports();

    renderReports();

}

// 8. 清除全部通報

document.getElementById("clearBtn")
    .addEventListener("click", function() {

        if (confirm("確定清除全部通報紀錄？")) {

            reports = [];

            saveReports();

            renderReports();

        }

    });

// 9. 網頁初始化

renderReports();

setTimeout(function() {

    map.invalidateSize();

}, 500);
