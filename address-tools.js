
export function getRoadNames(addresses) {

    return Object.keys(addresses || {}).sort(
        (a, b) => a.localeCompare(
            b, "zh-TW", { numeric: true }
        )
    );
}


export function getHouseNumbers(addresses, road) {

    return Object.keys(
        addresses[road] || {}
    ).sort(
        (a, b) => a.localeCompare(
            b, "zh-TW", { numeric: true }
        )
    );
}


export function distance(a, b) {

    const scale = Math.cos(
        a[0] * Math.PI / 180
    );

    return Math.hypot(
        (a[0] - b[0]) * 111320,
        (a[1] - b[1]) * 111320 * scale
    );
}


export function nearestAddress(
    addresses,
    point,
    roadName = "",
    maxDistance = 100
) {

    let nearest = null;

    let best = maxDistance;

    const roads = roadName
        ? [roadName]
        : Object.keys(addresses);

    for (const road of roads) {

        for (const [number, coordinate]
            of Object.entries(addresses[road] || {})) {

            if (
                !Array.isArray(coordinate)
                || coordinate.length !== 2
            ) {
                continue;
            }

            const d = distance(point, coordinate);

            if (d < best) {

                best = d;

                nearest = {
                    road,
                    number,
                    coordinate,
                    distance: d
                };
            }
        }
    }

    return nearest;
}


export function detectRoad(addresses, points) {

    if (points.length < 2) {
        return null;
    }

    const votes = new Map();

    const count = Math.min(points.length, 12);

    for (let i = 0; i < count; i++) {

        const index = Math.round(
            i * (points.length - 1) / (count - 1)
        );

        const nearest = nearestAddress(
            addresses,
            points[index],
            "",
            70
        );

        if (!nearest) continue;

        votes.set(
            nearest.road,
            (votes.get(nearest.road) || 0)
            + 1 / Math.max(nearest.distance, 5)
        );
    }

    const ranked = [...votes.entries()].sort(
        (a, b) => b[1] - a[1]
    );

    if (!ranked.length) {
        return null;
    }

    const road = ranked[0][0];

    const start = nearestAddress(
        addresses, points[0], road
    );

    const end = nearestAddress(
        addresses, points.at(-1), road
    );

    return {
        road,
        startNumber: start?.number || "",
        endNumber: end?.number || ""
    };
}


let reverseQueue = Promise.resolve();

const cache = new Map();


export function reverseRoad(point) {

    const key = point.map(
        n => n.toFixed(5)
    ).join(",");

    if (cache.has(key)) {
        return Promise.resolve(cache.get(key));
    }

    const task = reverseQueue.then(async () => {

        const url = new URL(
            "https://nominatim.openstreetmap.org/reverse"
        );

        url.search = new URLSearchParams({
            format: "jsonv2",
            lat: point[0],
            lon: point[1],
            zoom: 18,
            addressdetails: 1,
            "accept-language": "zh-TW"
        });

        const response = await fetch(url, {
            signal: AbortSignal.timeout(10000)
        });

        if (!response.ok) {
            throw new Error("道路辨識服務無法使用");
        }

        const data = await response.json();

        const address = data.address || {};

        const result = {
            road:
                address.road
                || address.residential
                || address.pedestrian
                || "",
            number: address.house_number || ""
        };

        cache.set(key, result);

        return result;
    });

    reverseQueue = task.catch(() => {}).then(
        () => new Promise(
            resolve => setTimeout(resolve, 1200)
        )
    );

    return task;
}
