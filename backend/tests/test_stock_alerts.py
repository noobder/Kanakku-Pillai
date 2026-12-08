"""Telling the owner when stock runs low or sells out."""


def product(client, **fields):
    body = {"name": "Candle", "price": 10, "qty": 12, "reorder_level": 5, **fields}
    return client.post("/items", json=body).json()


def sell(client, item, qty):
    return client.post("/sales", json={"item_id": item["id"], "qty": qty})


def actions(client):
    return [a["action"] for a in client.get("/activity").json()]


def alerts(client, name):
    return [a["type"] for a in client.get("/dashboard").json()["alerts"] if a.get("name") == name]


def test_warning_level_then_sold_out(client):
    candle = product(client)
    assert candle["low_stock"] is False and alerts(client, "Candle") == []

    assert sell(client, candle, 5).json()["item"]["low_stock"] is False   # 7 left
    low = sell(client, candle, 2).json()["item"]                           # 5 left: at the level
    assert low["low_stock"] and low["suggested_qty"] == 5
    assert alerts(client, "Candle") == ["low_stock"] and actions(client)[0] == "stock_low"

    sell(client, candle, 1)
    assert actions(client).count("stock_low") == 1                          # said once, not on every sale

    assert sell(client, candle, 4).json()["item"]["qty"] == 0
    assert alerts(client, "Candle") == ["out_of_stock"] and actions(client)[0] == "sold_out"
    refused = sell(client, candle, 1)
    assert refused.status_code == 400 and "0" in refused.json()["detail"]


def test_new_stock_clears_the_warning(client):
    candle = product(client, qty=0)
    assert candle["low_stock"] and candle["suggested_qty"] == 10
    assert client.patch(f"/items/{candle['id']}", json={"add_qty": 40}).json()["low_stock"] is False
    assert alerts(client, "Candle") == []
