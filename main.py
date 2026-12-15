
import json
import database
import U1358020
import U1358025


addresses = {}


def dispatch(raw):
    global addresses

    try:
        request = json.loads(raw)
        action = request.get("action")
        result = None

        if action == "init":
            database.restore(request.get("data", {}))
            addresses = request.get("addresses", {})

        elif action == "sync":
            database.sync_reports(
                request.get("reports", [])
            )

        elif action == "submit":
            result = U1358020.submit(
                request["data"],
                addresses
            )

        elif action == "add_route":
            result = U1358020.create_route(
                request["data"]
            )

        elif action == "delete_route":
            U1358020.delete_route(request["id"])

        elif action == "read_notifications":
            database.mark_all_read()

        elif action == "analyze":
            result = U1358025.choose_alternative(
                request.get("candidates", []),
                float(request.get("baseline", 0))
            )

        elif action != "list":
            raise ValueError("未知操作")

        U1358025.generate_notifications()

        data = database.export_data()

        route_status = {}

        for route in database.get_routes():
            route_status[route["id"]] = {
                "affected": [
                    r["id"]
                    for r in U1358025.affected_reports(route)
                ],
                "distance": U1358025.route_length(
                    route["points"]
                )
            }

        return json.dumps({
            "ok": True,
            **data,
            "summary": U1358025.summary(),
            "routeStatus": route_status,
            "result": result
        }, ensure_ascii=False)

    except Exception as error:
        return json.dumps({
            "ok": False,
            "error": str(error)
        }, ensure_ascii=False)
