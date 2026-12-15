
reports = []
routes = []
notifications = []


def restore(data):
    global reports, routes, notifications

    reports = data.get("reports", [])
    routes = data.get("routes", [])
    notifications = data.get("notifications", [])


def get_reports():
    return reports


def set_reports(data):
    global reports
    reports = data if isinstance(data, list) else []


def add_report(report):
    reports.insert(0, report)


def get_routes():
    return routes


def add_route(route):
    routes.insert(0, route)


def delete_route(route_id):
    routes[:] = [
        r for r in routes
        if r["id"] != route_id
    ]

    notifications[:] = [
        n for n in notifications
        if n["routeId"] != route_id
    ]


def get_notifications():
    return notifications


def add_notification(notification):
    if not any(
        n["id"] == notification["id"]
        for n in notifications
    ):
        notifications.insert(0, notification)


def read_notifications():
    for notification in notifications:
        notification["read"] = True
