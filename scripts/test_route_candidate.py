"""Synthetic coordinates only. No network, database or real tour content."""
import csv
import io
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import route_candidate as rc

# Synthetic equator points are code tests, not a route for Bengaluru.
POINTS=[(0,0),(.001,0),(.001,.001),(.002,.001)]
STOP_POINTS=[POINTS[0],POINTS[1],POINTS[-1]]


def ledger(points=STOP_POINTS, **overrides):
    f=io.StringIO(newline='');writer=csv.DictWriter(f,fieldnames=rc.FIELDS);writer.writeheader()
    for i,(lng,lat) in enumerate(points,1):
        row={"order":str(i),"stop_name":f"Synthetic {i}","entrance":"Test only","latitude":str(lat),"longitude":str(lng),"source_url":"https://example.invalid/fixture","source_date":"2026-12-01","confidence":"low","public_access":"unknown","opening_hours":"unknown","accessibility":"unknown","field_status":"pending","field_verified_by":"","field_verified_date":"","notes":"Synthetic test; no real stop"}
        row.update(overrides);writer.writerow(row)
    return f.getvalue().encode()


def gpx(points=POINTS):
    coords=''.join(f'<trkpt lat="{lat}" lon="{lng}"/>' for lng,lat in points)
    return f'<gpx><trk><trkseg>{coords}</trkseg></trk></gpx>'.encode()


def router():
    total=sum(rc.distance(a,b) for a,b in zip(POINTS,POINTS[1:]));first=rc.distance(*POINTS[:2]);second=total-first
    return {"code":"Ok","waypoints":[{"location":list(p)} for p in STOP_POINTS],"routes":[{"geometry":{"type":"LineString","coordinates":[list(p) for p in POINTS]},"distance":total,"duration":300,"legs":[{"distance":first,"duration":100},{"distance":second,"duration":200}]}]}


class RouteTests(unittest.TestCase):
    def setUp(self):self.stops=rc.read_ledger(ledger(),3)
    def test_ledger_keeps_order_and_provenance(self):
        self.assertEqual([s['coordinates'] for s in self.stops],STOP_POINTS)
        self.assertEqual(self.stops[0]['field_status'],'pending')
        self.assertEqual(self.stops[0]['source_date'],'2026-12-01')
    def test_ledger_rejects_invalid_values_count_and_unsubstantiated_review(self):
        bad=[ledger(latitude='91'),ledger(longitude='nan'),ledger(order='2'),ledger(source_url='javascript:bad'),ledger(source_date='2026-99-30'),ledger(field_status='verified'),ledger(field_verified_date='2026-12-12'),ledger(public_access='maybe'),ledger(points=[STOP_POINTS[0],STOP_POINTS[0],STOP_POINTS[2]]),b'wrong,header\n']
        for data in bad:
            with self.subTest(data=data[:60]),self.assertRaises(rc.CandidateError):rc.read_ledger(data,3)
        with self.assertRaises(rc.CandidateError):rc.read_ledger(ledger(),13)
    def test_gpx_single_track_and_route_order(self):
        points=rc.parse_gpx(gpx());self.assertEqual(points,POINTS)
        checks=rc.verify_order(self.stops,points,15)
        self.assertEqual([x['order'] for x in checks],[1,2,3]);self.assertEqual(sorted(x['along_m'] for x in checks),[x['along_m'] for x in checks])
    def test_gpx_rejects_invalid_discontinuous_oversized_or_degenerate(self):
        for data in [b'<!DOCTYPE gpx [<!ENTITY x "bad">]><gpx/>',b'<gpx><trk><trkseg/><trkseg/></trk></gpx>',b'<gpx><trk/><rte/></gpx>',b'<notgpx/>',gpx([(0,0),(0,0)]),gpx([(0,0),(999,0)]),gpx([(0,0),(.001,0)]*2501),b'<gpx>']:
            with self.subTest(data=data[:70]),self.assertRaises(rc.CandidateError):rc.parse_gpx(data)
    def test_route_cannot_miss_or_reverse_stops(self):
        for points in [list(reversed(POINTS)),[POINTS[0],POINTS[-1]]]:
            with self.assertRaises(rc.CandidateError):rc.verify_order(self.stops,points,15)
        ordered=rc.read_ledger(ledger(points=[POINTS[0],POINTS[2],POINTS[1],POINTS[-1]]),4)
        with self.assertRaises(rc.CandidateError):rc.verify_order(ordered,POINTS,15)
    def test_router_response_preserves_geometry_and_metrics(self):
        points,metrics=rc.parse_router(json.dumps(router()).encode(),self.stops,15)
        self.assertEqual(points,POINTS);self.assertEqual(metrics['reported_duration_s'],300)
        self.assertEqual(len(rc.verify_order(self.stops,points,15)),3)
    def test_router_failures_rejected(self):
        changes=[lambda r:r.update(code='NoRoute'),lambda r:r.update(waypoints=[]),lambda r:r['waypoints'].reverse(),lambda r:r['waypoints'][1].update(location=[1,1]),lambda r:r['routes'][0].update(legs=[]),lambda r:r['routes'][0]['legs'][0].update(distance=-1),lambda r:r['routes'][0].update(distance=1),lambda r:r['routes'][0].update(duration=float('nan')),lambda r:r['routes'][0]['geometry'].update(coordinates=[[0,0],[181,0]]),lambda r:r['routes'][0]['geometry'].update(coordinates=[[False,0],[.001,0]])]
        for change in changes:
            r=router();change(r)
            with self.subTest(r=r),self.assertRaises(rc.CandidateError):rc.parse_router(json.dumps(r).encode(),self.stops,15)
    def test_cli_creates_three_review_only_outputs_and_does_not_overwrite(self):
        with tempfile.TemporaryDirectory() as t:
            base=Path(t);l=base/'stops.csv';g=base/'track.gpx';out=base/'result';l.write_bytes(ledger());g.write_bytes(gpx())
            args=['--walk','Synthetic test','--ledger',str(l),'--gpx',str(g),'--output',str(out),'--expected-stops','3','--max-snap-m','15']
            self.assertEqual(rc.main(args),0)
            self.assertEqual({p.name for p in out.iterdir()},{'route.geojson','route.gpx','review.json'})
            review=json.loads((out/'review.json').read_text());self.assertEqual(review['status'],'candidate_only');self.assertTrue(review['requires_owner_approval']);self.assertTrue(review['review_blockers'])
            self.assertEqual(rc.parse_gpx((out/'route.gpx').read_bytes()),POINTS)
            before=(out/'review.json').read_bytes();self.assertEqual(rc.main(args),2);self.assertEqual((out/'review.json').read_bytes(),before)
    def test_cli_refuses_before_network_or_output_on_bad_inputs(self):
        with tempfile.TemporaryDirectory() as t:
            base=Path(t);l=base/'stops.csv';l.write_bytes(ledger());out=base/'result';g=base/'track.gpx';g.write_bytes(gpx(list(reversed(POINTS))))
            common=['--walk','test','--ledger',str(l),'--output',str(out)]
            with patch.object(rc,'fetch_router',side_effect=AssertionError('must not call network')):
                self.assertEqual(rc.main(common+['--router-url','https://example.invalid/foot']),2)
                self.assertEqual(rc.main(common+['--router-url','https://example.invalid/foot','--allow-network','--expected-stops','13']),2)
            self.assertEqual(rc.main(common+['--gpx',str(g)]),2)
            self.assertEqual(rc.main(common+['--router-response',str(g)]),2)
            self.assertFalse(out.exists())
    def test_router_url_has_no_unapproved_redirect_or_credentials(self):
        for url in ['http://example.invalid','https://user:pass@example.invalid','https://example.invalid?x=1']:
            with self.assertRaises(rc.CandidateError):rc.fetch_router(url,self.stops)
        with self.assertRaises(rc.CandidateError):rc.NoRedirect().redirect_request(None,None,302,'',{},'https://example.invalid')

if __name__=='__main__': unittest.main()
