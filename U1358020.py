
# 組員一：接收與驗證通報

import database
from datetime import datetime
from uuid import uuid4
from math import isfinite

ROADS = [
    '中正路',
    '中山路',
    '民族路',
    '復興路',
    '恭敬路',
    '新東街',
    '至公路'
]

TYPES = [
    '交通事故',
    '道路施工',
    '交通阻塞',
    '道路封閉',
    '其他路況'
]


def submit(data, addresses):

    road = str(data.get('road', '')).strip()
    kind = data.get('type')

    # 確認道路與事件類型

    if road not in ROADS or kind not in TYPES:
        raise ValueError('請確認道路及事件類型')

    a = str(data.get('startNumber') or '門牌不明')
    b = str(data.get('endNumber') or '門牌不明')

    points = data.get('points', [])

    # 地圖繪製模式

    if points:

        if len(points) < 2:
            raise ValueError('請完成畫線')

        mode = '使用者繪製路段（門牌需確認）'

    # 門牌選擇模式

    else:

        lookup = {
            str(x['number']): [x['lat'], x['lng']]
            for x in addresses.get(road, [])
        }

        if a not in lookup or b not in lookup:
            raise ValueError(
                '請選擇已收錄門牌，或畫線通報'
            )

        points = [lookup[a], lookup[b]]

        mode = '門牌區間示意直線'

    # 驗證地圖座標

    for p in points:

        if (
            len(p) != 2
            or not all(
                isinstance(v, (int, float))
                and isfinite(v)
                for v in p
            )
            or not (
                24.50 <= p[0] <= 24.61
                and 120.75 <= p[1] <= 120.89
            )
        ):

            raise ValueError(
                '座標超出苗栗市測試範圍'
            )

    # 建立通報紀錄

    report = dict(

        id=str(uuid4()),

        road=road,

        type=kind,

        startNumber=a,

        endNumber=b,

        points=points,

        start=points[0],

        end=points[-1],

        mode=mode,

        description=str(
            data.get('description')
            or '無詳細說明'
        ),

        time=datetime.now().strftime(
            '%Y-%m-%d %H:%M:%S'
        )
    )

    # 將通報傳入資料庫

    database.add_report(report)

    return report
