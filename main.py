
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

            database.restore(
                request.get("data", {})
            )

            addresses = request.get(
                "addresses", {}
            )

        elif action == "sync":

            database.set_reports(
                request.get("reports", [])
            )

        elif action == "submit":

            result = U1358020.submit(
                request.get("data", {}),
                addresses
            )

        elif action == "add_route":

            result = U1358020.add_route(
                request.get("data", {})
            )

        elif action == "delete_route":

            database.delete_route(
                request.get("id")
            )

        elif action == "read_notifications":

            database.read_notifications()

        elif action == "analyze":

            result = U1358025.choose_alternative(
                request.get("candidates", []),
                request.get("baseline", 0),
                request.get("original", [])
            )

            return json.dumps({
                "ok": True,
                "result": result
            }, ensure_ascii=False)

        elif action != "list":

            raise ValueError("未知的操作")

        U1358025.generate_notifications()

        return json.dumps({
            "ok": True,
            "result": result,
            "reports": database.get_reports(),
            "routes": database.get_routes(),
            "notifications": database.get_notifications(),
            "routeStatus": U1358025.route_status(),
            "summary": U1358025.summary()
        }, ensure_ascii=False)

    except Exception as error:

        return json.dumps({
            "ok": False,
            "error": str(error)
        }, ensure_ascii=False)
