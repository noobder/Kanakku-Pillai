import sqlite3

from app.backup import backup_now


def test_backup_is_a_readable_copy_with_the_data(client):
    target = backup_now()
    assert target and target.name.startswith("shop-")
    with sqlite3.connect(target) as copy:
        assert copy.execute("select count(*) from customers").fetchone()[0] == 8
