import unittest
from datetime import date
from safety import validate_dates, validate_route, budget_filter, valid_price, is_test_token, WindowLimiter

class SafetyTests(unittest.TestCase):
    def test_valid_route(self):
        validate_route("BOS", "LHR", "2027-01-01", "2027-01-04", 2, date(2026,12,18))
    def test_past_and_reversed_dates(self):
        for depart, returning in [("2026-01-01",None),("2027-01-03","2027-01-01"),("2027-02-30",None),("20270101",None)]:
            with self.subTest(depart=depart), self.assertRaises(ValueError):
                validate_dates(depart, returning, date(2026,12,18))
    def test_bad_airport_or_passengers(self):
        for o,d,n in [("BOS","BOS",1),("BOS","??",1),("BOS","LHR",0),("BOS","LHR",10)]:
            with self.subTest(o=o,d=d,n=n), self.assertRaises(ValueError):
                validate_route(o,d,"2027-01-01",passengers=n,today=date(2026,12,18))
    def test_budget_and_invalid_prices(self):
        f=[{"price":50},{"price":90},{"price":0},{"price":"nan"}]
        self.assertEqual(budget_filter(f,80,1),([f[0]],1,None))
        group,over,note=budget_filter(f,80,2)
        self.assertEqual(group,f[:2]);self.assertEqual(over,0);self.assertIn("not applied",note)
        self.assertFalse(valid_price(float("inf")))
    def test_booking_test_tokens(self):
        self.assertTrue(is_test_token("duffel_test_example"))
        for token in (None,"duffel_live_example","duffel_test_","not-a-token"):
            self.assertFalse(is_test_token(token))
    def test_bounded_window_limiter(self):
        now=[0]
        limiter=WindowLimiter(per_client=2,total=3,seconds=60,clock=lambda:now[0])
        self.assertTrue(limiter.allow("a"));self.assertTrue(limiter.allow("a"))
        self.assertFalse(limiter.allow("a"));self.assertTrue(limiter.allow("b"))
        self.assertFalse(limiter.allow("c"))
        now[0]=61
        self.assertTrue(limiter.allow("c"))
        self.assertEqual(list(limiter.clients),["c"])

if __name__=="__main__":
    unittest.main()
