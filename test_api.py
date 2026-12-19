"""API tests using fictional provider/database doubles; never call external APIs."""
import importlib.util
import os
import sys
import types
import unittest
from datetime import datetime, timedelta, timezone
from unittest.mock import patch, MagicMock
from fastapi.testclient import TestClient

# Install doubles only for missing provider libraries. No external service is used.
if importlib.util.find_spec("serpapi") is None:
    m=types.ModuleType("serpapi");m.Client=MagicMock();sys.modules["serpapi"]=m
if importlib.util.find_spec("openai") is None:
    m=types.ModuleType("openai");m.OpenAI=MagicMock();sys.modules["openai"]=m
if importlib.util.find_spec("psycopg") is None:
    m=types.ModuleType("psycopg");m.connect=MagicMock()
    rows=types.ModuleType("psycopg.rows");rows.dict_row=object()
    m.rows=rows;sys.modules["psycopg"]=m;sys.modules["psycopg.rows"]=rows
with patch.dict(os.environ,{"SERPAPI_KEY":"","OPENAI_API_KEY":"","OPENAI_MODEL":"","DUFFEL_ACCESS_TOKEN":"","DATABASE_URL":""}):
    import main

class APITests(unittest.TestCase):
    def setUp(self):
        self.client=TestClient(main.app)
        main.request_limits=main.WindowLimiter(per_client=100,total=1000)
        main.expensive_limits=main.WindowLimiter(per_client=100,total=1000)

    def test_health_no_store(self):
        response=self.client.get("/api/v1/health")
        self.assertEqual(response.status_code,200)
        self.assertEqual(response.headers["cache-control"],"no-store")
        self.assertFalse(response.json()["duffel_configured"])

    def test_manual_search_validation_before_provider(self):
        with patch.object(main,"serp_search") as search:
            r=self.client.post("/api/v1/flights/search",json={"origin":"BOS","destination":"BOS","depart_date":"2020-01-01"})
            self.assertEqual(r.status_code,400)
            search.assert_not_called()

    def test_manual_search_success(self):
        d=(datetime.now(timezone.utc).date()+timedelta(days=2)).isoformat()
        with patch.object(main,"serp_search",return_value=[{"price":500}]) as search:
            r=self.client.post("/api/v1/flights/search",json={"origin":"BOS","destination":"LHR","depart_date":d})
            self.assertEqual(r.status_code,200)
            self.assertEqual(r.json()["flights"],[{"price":500}])
            search.assert_called_once()

    def test_unconfirmed_budget_cannot_directly_trigger_search(self):
        d=(datetime.now(timezone.utc).date()+timedelta(days=2)).isoformat()
        with patch.object(main,"nearby_airports") as lookup:
            r=self.client.post("/api/v1/ai/search",json={"state":{"origin_text":"Boston","destination_city":"London","date_start":d,"budget_usd":800}})
            self.assertEqual(r.status_code,400);lookup.assert_not_called()

    def test_ai_cannot_guess_budget_scope(self):
        d=(datetime.now(timezone.utc).date()+timedelta(days=2)).isoformat()
        prior=main.TripState(origin_text="Boston",destination_city="London",date_start=d,budget_usd=800)
        guessed=main.AIChatResponse(message="Ready",state=prior.model_copy(update={"budget_is_per_person":True}),ready_to_search=True)
        result=main.finalize_chat_state(prior,guessed,"yes")
        self.assertFalse(result.ready_to_search);self.assertIsNone(result.state.budget_is_per_person)
        self.assertIn("budget_is_per_person",result.missing_fields)
        answer=main.finalize_chat_state(prior,guessed,"per person")
        self.assertTrue(answer.ready_to_search)
        self.assertTrue(answer.state.budget_is_per_person)

    def test_management_token_header_not_query(self):
        # Legacy query-only callers must not gain access.
        self.assertEqual(self.client.get("/api/v1/bookings/123?manage_token=fictional").status_code,401)
        with patch.object(main,"_require_booking_access",return_value={"id":123,"status":"confirmed"}) as access:
            r=self.client.get("/api/v1/bookings/123",headers={"X-Booking-Token":"fictional-test-token"})
            self.assertEqual(r.status_code,200)
            access.assert_called_once_with(123,"fictional-test-token")
            self.assertNotIn("manage_token",r.json()["booking"])

    def test_direct_provider_order_access_removed(self):
        self.assertEqual(self.client.get("/api/v1/duffel/orders/ord_sample").status_code,410)

    def test_live_duffel_token_rejected_before_provider(self):
        with patch.object(main,"DUFFEL_ACCESS_TOKEN","duffel_live_fake"):
            with self.assertRaises(main.HTTPException) as err:
                main.duffel_headers()
            self.assertEqual(err.exception.status_code,403)

    def test_test_checkout_needs_storage(self):
        with patch.object(main,"DUFFEL_ACCESS_TOKEN","duffel_test_fake"),patch.object(main,"DATABASE_URL",""):
            r=self.client.post("/api/v1/duffel/orders/test",json={"offer_id":"off_sample","passengers":[{"id":"pas_1","given_name":"Test","family_name":"Traveler","born_on":"1990-01-01","gender":"m","title":"mr"}]})
            self.assertEqual(r.status_code,503)

    def test_origin_header_and_rate_limit(self):
        r=self.client.options("/api/v1/flights/search",headers={"Origin":"https://travel.nocbridge.com","Access-Control-Request-Method":"POST"})
        self.assertEqual(r.headers.get("access-control-allow-origin"),"https://travel.nocbridge.com")
        main.request_limits=main.WindowLimiter(per_client=1,total=1)
        self.client.get("/api/v1/duffel/orders/ord_sample")
        r=self.client.get("/api/v1/duffel/orders/ord_sample")
        self.assertEqual(r.status_code,429);self.assertEqual(r.headers.get("retry-after"),"60")

if __name__=="__main__":
    unittest.main()
