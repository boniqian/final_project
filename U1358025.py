
from math import cos, radians, hypot
from datetime import datetime, timezone
from collections import Counter
import database


ALERT_DISTANCE = 30
AVOID_DISTANCE = 12

PENALTIES = {
    "道路施工": 120,
    "交通事故": 240,
    "交通阻塞": 180,
    "其他路況": 0
}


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

    length = dx * dx + dy * dy

    if length == 0:
        return hypot(px - ax, py - ay)

    t = (
        (px - ax) * dx +
        (py - ay) * dy
    ) / length

    t = max(0, min(1, t))

    return hypot(
        px - ax - t * dx,
        py - ay - t * dy
    )


def cross(a, b, c):

    return (
        (b[0] - a[0]) * (c[1] - a[1])
        - (b[1] - a[1]) * (c[0] - a[0])
    )


def segment_distance(a, b, c, d):

    if (
        cross(a, b, c) * cross(a, b, d) < 0
        and
        cross(c, d, a) * cross(c, d, b) < 0
    ):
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

            if segment_distance(a, b, c, d) <= threshold:
                return True

    return False


def route_length(points):

    converted = [xy(p) for p in points]

    return sum(
        hypot(b[0] - a[0], b[1] - a[1])
        for a, b in zip(converted, converted[1:])
    )


def affected_reports(route):

    return [
        report
        for report in database.get_reports()
        if route_affected(
            route.get("points", []),
            report.get("points", [])
        )
    ]


def generate_notifications():

    for route in database.get_routes():

        for report in affected_reports(route):

            database.add_notification({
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
            })


def route_status():

    return {
        route["id"]: {
            "distance": route_length(route["points"]),
            "affected": [
                r["id"]
                for r in affected_reports(route)
            ]
        }
        for route in database.get_routes()
    }


def summary():

    reports = database.get_reports()

    return {
        "total": len(reports),
        "types": dict(
            Counter(r["type"] for r in reports)
        ),
        "unread": sum(
            not n.get("read", False)
            for n in database.get_notifications()
        )
    }


def route_difference(candidate, original):

    if len(original) < 2:
        return 1

    original = [xy(p) for p in original]
    candidate = [xy(p) for p in candidate]

    total = 0
    different = 0

    for a, b in zip(candidate, candidate[1:]):

        length = hypot(
            b[0] - a[0],
            b[1] - a[1]
        )

        middle = (
            (a[0] + b[0]) / 2,
            (a[1] + b[1]) / 2
        )

        nearest = min(
            point_segment_distance(middle, c, d)
            for c, d in zip(original, original[1:])
        )

        total += length

        if nearest > 25:
            different += length

    return different / total if total else 0


def choose_alternative(
    candidates,
    baseline,
    original=None
):

    evaluated = []

    for candidate in candidates:

        points = candidate.get("points", [])
        duration = candidate.get("duration", 0)

        if len(points) < 2 or duration <= 0:
            continue

        affected = []
        penalty = 0
        closed = False

        for report in database.get_reports():

            if not route_affected(
                points,
                report.get("points", []),
                AVOID_DISTANCE
            ):
                continue

            event_type = report.get("type", "")

            if event_type == "道路封閉":
                closed = True
                break

            affected.append({
                "id": report["id"],
                "road": report["road"],
                "type": event_type
            })

            penalty += PENALTIES.get(
                event_type, 0
            )

        if closed:
            continue

        difference = route_difference(
            points,
            original or []
        )

        if original and difference < 0.08:
            continue

        result = dict(candidate)

        result["affected"] = affected
        result["fullyAvoided"] = not affected
        result["estimatedDelay"] = penalty
        result["originalDuration"] = duration
        result["duration"] = duration + penalty

        result["difference"] = (
            result["duration"] - baseline
        )

        result["similarTime"] = (
            baseline > 0
            and result["duration"] <= baseline * 1.2
        )

        evaluated.append(result)

    if not evaluated:
        return None

    best = min(
        evaluated,
        key=lambda r: (
            not r["fullyAvoided"],
            r["duration"]
        )
    )

    best["checkedCandidates"] = len(candidates)

    best["safeCandidates"] = sum(
        r["fullyAvoided"]
        for r in evaluated
    )

    return best
