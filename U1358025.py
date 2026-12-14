
# 組員二：彙整、查詢、統計與刪除

import database
from collections import Counter


# 取得通報紀錄

def records(road=''):

    return [
        r for r in database.get_reports()
        if not road or r['road'] == road
    ]


# 統計通報資料

def summary():

    rows = records()

    return {

        'total': len(rows),

        'types': dict(
            Counter(r['type'] for r in rows)
        )
    }


# 刪除指定通報

def remove(id):

    database.delete_report(id)


# 清除全部通報

def clear_all():

    database.clear()
