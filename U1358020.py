
from datetime import datetime, timezone
from uuid import uuid4
from math import isfinite
import database


TYPES = [
    "道路施工",
    "交通事故",
    "交通阻塞",
    "道路封閉",
    "其他路況"
]


def valid_point(point):

    try:
        lat, lng = map(float, point)

        return (
            isfinite(lat)
            and isfinite(lng)
            and 24.45 <= lat <= 24.65
            and 120.70 <= lng <= 120.95
        )

    except (ValueError, TypeError):
        return False


def validate_points(points):

    if len(points) < 2:
        raise ValueError("請至少繪製兩個位置")

    if len(points) > 2000:
        raise ValueError("繪製點數過多")

    if not all(valid_point(p) for p in points):
        raise ValueError("座標不正確或超出服務範圍")

    return [
        [float(p[0]), float(p[1])]
        for p in points
    ]


def submit(data, addresses):

    road = str(data.get("road", "")).strip()

    event_type = data.get("type", "")

    start_number = str(
        data.get("startNumber", "")
    ).strip()

    end_number = str(
        data.get("endNumber", "")
    ).strip()

    if not road or len(road) > 100:
        raise ValueError("請輸入正確的道路名稱")

    if event_type not in TYPES:
        raise ValueError("請選擇路況類型")

    points = data.get("points") or []

    if points:

        points = validate_points(points)

        mode = "使用者繪製路段"

    else:

        numbers = addresses.get(road, {})

        if (
            start_number not in numbers
            or end_number not in numbers
        ):
            raise ValueError(
                "請選擇有效門牌或直接繪製路段"
            )

        points = validate_points([
            numbers[start_number],
            numbers[end_number]
        ])

        mode = "門牌區間示意"

    report = {
        "id": str(uuid4()),
        "road": road,
        "startNumber": start_number,
        "endNumber": end_number,
        "type": event_type,
        "description": str(
            data.get("description", "")
        )[:300],
        "time": datetime.now(
            timezone.utc
        ).isoformat(),
        "start": points[0],
        "end": points[-1],
        "points": points,
        "mode": mode
    }

    database.add_report(report)

    return report


def add_route(data):

    name = str(
        data.get("name", "")
    ).strip()

    if not name:
        raise ValueError("請輸入常用路線名稱")

    points = validate_points(
        data.get("points", [])
    )

    route = {
        "id": str(uuid4()),
        "name": name[:40],
        "points": points,
        "start": points[0],
        "end": points[-1],
        "time": datetime.now(
            timezone.utc
        ).isoformat()
    }

    database.add_route(route)

    return route
