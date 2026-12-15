
from datetime import datetime, timezone
from uuid import uuid4
from math import isfinite
import database


ROADS = [
    "中正路",
    "中山路",
    "民族路",
    "復興路",
    "恭敬路",
    "新東街",
    "至公路"
]

TYPES = [
    "道路施工",
    "交通事故",
    "交通阻塞",
    "道路封閉",
    "其他路況"
]


def now():
    return datetime.now(timezone.utc).isoformat()


def validate_points(points):
    if not isinstance(points, list) or len(points) < 2:
        raise ValueError("請至少繪製兩個位置")

    if len(points) > 5000:
        raise ValueError("繪製點數過多")

    result = []

    for point in points:
        if len(point) != 2:
            raise ValueError("座標格式錯誤")

        lat = float(point[0])
        lng = float(point[1])

        if not isfinite(lat) or not isfinite(lng):
            raise ValueError("無效座標")

        if not (
            24.50 <= lat <= 24.61
            and 120.75 <= lng <= 120.89
        ):
            raise ValueError("超出苗栗市服務範圍")

        result.append([lat, lng])

    return result


def submit(data, addresses):
    road = data.get("road", "")
    event_type = data.get("type", "")
    start_number = str(data.get("startNumber", ""))
    end_number = str(data.get("endNumber", ""))

    if road not in ROADS:
        raise ValueError("請選擇道路")

    if event_type not in TYPES:
        raise ValueError("請選擇路況類型")

    points = data.get("points", [])

    if points:
        points = validate_points(points)
        mode = "使用者繪製路段"
    else:
        road_addresses = addresses.get(road, {})

        start = road_addresses.get(start_number)
        end = road_addresses.get(end_number)

        if not start or not end:
            raise ValueError("請選擇有效門牌或繪製路段")

        def coordinate(item):
            if isinstance(item, dict):
                return [item["lat"], item["lng"]]
            return item

        points = validate_points([
            coordinate(start),
            coordinate(end)
        ])

        mode = "門牌區間示意直線"

    return {
        "id": str(uuid4()),
        "road": road,
        "type": event_type,
        "startNumber": start_number,
        "endNumber": end_number,
        "description": str(
            data.get("description", "")
        )[:300],
        "time": now(),
        "points": points,
        "start": points[0],
        "end": points[-1],
        "mode": mode
    }


def create_route(data):
    name = str(data.get("name", "")).strip()

    if not name:
        raise ValueError("請輸入常用路線名稱")

    points = validate_points(data.get("points", []))

    route = {
        "id": str(uuid4()),
        "name": name[:40],
        "points": points,
        "start": points[0],
        "end": points[-1],
        "time": now()
    }

    database.add_route(route)

    return route


def delete_route(route_id):
    database.delete_route(route_id)
