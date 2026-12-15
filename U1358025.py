
from math import cos, radians, hypot
from collections import Counter
from datetime import datetime, timezone
import database


ALERT_DISTANCE = 30
AVOID_DISTANCE = 15


def xy(point):
    lat, lng = point

    return (
        lng * 111320 * cos(radians(24.55)),
        lat * 111320
    )


def point_segment_distance(p, a, b):
    px, py = p
    ax, ay = a
    bx, by = b

    dx = bx - ax
    dy = by - ay

    length_squared = dx * dx + dy * dy

    if length_squared == 0:
        return hypot(px - ax, py - ay)

    t = (
        (px - ax) * dx +
        (py - ay) * dy
    ) / length_squared

    t = max(0, min(1, t))

    return hypot(
        px - (ax + t * dx),
        py - (ay + t * dy)
    )


def cross(a, b, c):
    return (
        (b[0] - a[0]) * (c[1] - a[1])
        - (b[1] - a[1]) * (c[0] - a[0])
    )


def intersects(a, b, c, d):
    return (
        cross(a, b, c) * cross(a, b, d) < 0
        and
        cross(c, d, a) * cross(c, d, b) < 0
    )


def segment_distance(a, b, c, d):
    if intersects(a, b, c, d):
        return 0

    return min(
        point_segment_distance(a, c, d),
        point_segment_distance(b, c, d),
        point_segment_distance(c, a, b),
        point_segment_distance(d, a, b)
    )


def route_affected(
    route_points,
    event_points,
    threshold=ALERT_DISTANCE
):
    if len(route_points) < 2:
        return False

    if len(event_points) < 2:
        return False

    route = [xy(p) for p in route_points]
    event = [xy(p) for p in event_points]

    for a, b in zip(route, route[1:]):
        for c, d in zip(event, event[1:]):

            if (
                max(a[0], b[0]) + threshold
                < min(c[0], d[0])
                or
                max(c[0], d[0]) + threshold
                < min(a[0], b[0])
                or
                max(a[1], b[1]) + threshold
                < min(c[1], d[1])
                or
                max(c[1], d[1]) + threshold
                < min(a[1], b[1])
            ):
                continue

            distance = segment_distance(a, b, c, d)

            if distance <= threshold:
                return True

    return False


def affected_reports(route):
    return [
        report
        for report in database.get_reports()
        if route_affected(
            route["points"],
            report.get("points", [])
        )
    ]


def generate_notifications():
    for route in database.get_routes():

        for report in affected_reports(route):

            notification = {
                "id": route["id"] + "_" + report["id"],
                "routeId": route["id"],
                "reportId": report["id"],
                "routeName": route["name"],
                "road": report["road"],
                "type": report["type"],
                "message": (
                    f'{route["name"]}受到影響：'
                    f'{report["road"]}發生'
                    f'{report["type"]}'
                ),
                "time": datetime.now(
                    timezone.utc
                ).isoformat(),
                "read": False
            }

            database.add_notification(notification)


def summary():
    reports = database.get_reports()

    return {
        "total": len(reports),
        "types": dict(
            Counter(r["type"] for r in reports)
        ),
        "unread": sum(
            not n["read"]
            for n in database.get_notifications()
        )
    }


def route_length(points):
    converted = [xy(p) for p in points]

    return sum(
        hypot(b[0] - a[0], b[1] - a[1])
        for a, b in zip(converted, converted[1:])
    )


def choose_alternative(candidates, baseline):
    safe_routes = []

    for candidate in candidates:

        points = candidate.get("points", [])

        if len(points) < 2:
            continue

        if candidate.get("duration", 0) <= 0:
            continue

        blocked = any(
            route_affected(
                points,
                report.get("points", []),
                AVOID_DISTANCE
            )
            for report in database.get_reports()
        )

        if not blocked:
            safe_routes.append(candidate)

    if not safe_routes:
        return None

    best = dict(
        min(
            safe_routes,
            key=lambda r: r["duration"]
        )
    )

    best["difference"] = (
        best["duration"] - baseline
    )

    best["similarTime"] = (
        baseline > 0
        and best["duration"] <= baseline * 1.2
    )

    best["checkedCandidates"] = len(candidates)
    best["safeCandidates"] = len(safe_routes)

    return best
