import unittest
from phone_status import available


class SenderTest(unittest.TestCase):
    def test_senders(self):
        ok = {"status": "OK", "status_code": 100}
        self.assertFalse(available(ok, ""))
        self.assertFalse(available(dict(ok, senders=[]), ""))
        several = dict(ok, senders=["Tempo", "Other"])
        self.assertTrue(available(several, ""))
        self.assertTrue(available(several, "Tempo"))
        ready = dict(ok, senders=["Tempo"])
        self.assertTrue(available(ready, ""))
        self.assertTrue(available(ready, "Tempo"))
        self.assertFalse(available(ready, "Other"))
        for bad in [{}, dict(ok, status="ERROR"), dict(ok, senders=None)]:
            with self.assertRaises(ValueError):
                available(bad, "")
