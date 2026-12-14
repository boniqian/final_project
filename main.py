
# 網頁與 Python 的統一入口

import json
import database
import U1358020
import U1358025

addresses = {}


def dispatch(raw):

    global addresses

    try:

        req = json.loads(raw)

        action = req['action']

        # 初始化資料庫

        if action == 'init':

            database.restore(
                req.get('reports', [])
            )

            addresses = req.get(
                'addresses', {}
            )

        # 呼叫組員一的通報程式

        elif action == 'submit':

            U1358020.submit(
                req['data'],
                addresses
            )

        # 呼叫組員二的刪除功能

        elif action == 'delete':

            U1358025.remove(
                req['id']
            )

        # 清除全部資料

        elif action == 'clear':

            U1358025.clear_all()

        # 查詢資料

        elif action != 'list':

            raise ValueError('未知操作')

        # 回傳彙整後的結果

        return json.dumps({

            'ok': True,

            'reports': U1358025.records(),

            'summary': U1358025.summary()

        }, ensure_ascii=False)

    except Exception as e:

        return json.dumps({

            'ok': False,

            'error': str(e)

        }, ensure_ascii=False)
