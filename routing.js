
const SERVERS = [
    "https://router.project-osrm.org",
    "https://routing.openstreetmap.de/routed-car"
];

const cache = new Map();

export const delay = ms =>
    new Promise(resolve => setTimeout(resolve, ms));


export async function requestRoutes(
    points,
    alternatives = true
) {

    const coordinates = points.map(
        p => `${p[1].toFixed(6)},${p[0].toFixed(6)}`
    ).join(";");

    const key = coordinates + "|" + alternatives;

    if (cache.has(key)) {

        const saved = cache.get(key);

        if (Date.now() - saved.time < 300000) {
            return saved.routes;
        }
    }

    let lastError;

    for (const server of SERVERS) {

        try {

            const url =
                `${server}/route/v1/driving/${coordinates}`
                + `?alternatives=${alternatives}`
                + "&overview=full"
                + "&geometries=geojson";

            const response = await fetch(url, {
                signal: AbortSignal.timeout(12000)
            });

            if (!response.ok) {
                throw new Error(
                    `HTTP ${response.status}`
                );
            }

            const data = await response.json();

            if (
                data.code !== "Ok"
                || !data.routes?.length
            ) {
                throw new Error("找不到道路路線");
            }

            const routes = data.routes.map(route => ({
                points: route.geometry.coordinates.map(
                    p => [p[1], p[0]]
                ),
                duration: route.duration,
                distance: route.distance
            }));

            cache.set(key, {
                time: Date.now(),
                routes
            });

            return routes;

        } catch (error) {

            lastError = error;

            await delay(1200);
        }
    }

    throw new Error(
        "道路服務查詢失敗：" +
        (lastError?.message || "")
    );
}


export function sampleRoute(points, count = 8) {

    if (points.length <= count) {
        return points;
    }

    return Array.from(
        { length: count },
        (_, i) => points[
            Math.round(
                i * (points.length - 1) / (count - 1)
            )
        ]
    );
}


export function createDetours(report) {

    const points = report.points || [];

    if (points.length < 2) return [];

    const first = points[0];
    const last = points.at(-1);

    const lat = (first[0] + last[0]) / 2;
    const lng = (first[1] + last[1]) / 2;

    const latScale = 111320;

    const lngScale =
        111320 * Math.cos(lat * Math.PI / 180);

    const dx = (last[1] - first[1]) * lngScale;
    const dy = (last[0] - first[0]) * latScale;

    const length = Math.hypot(dx, dy) || 1;

    const nx = -dy / length;
    const ny = dx / length;

    const detours = [];

    for (const offset of [100, 200, 350, 600]) {

        for (const side of [1, -1]) {

            detours.push([
                lat + side * ny * offset / latScale,
                lng + side * nx * offset / lngScale
            ]);
        }
    }

    return detours;
}


export function uniqueRoutes(routes) {

    const seen = new Set();

    return routes.filter(route => {

        const key = JSON.stringify(
            sampleRoute(route.points, 12).map(
                p => p.map(n => n.toFixed(5))
            )
        );

        if (seen.has(key)) return false;

        seen.add(key);

        return true;
    });
}
