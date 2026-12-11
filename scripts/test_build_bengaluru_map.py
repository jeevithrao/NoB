"""Deterministic checks, no external downloads."""
import gzip
from pathlib import Path
import struct
import tempfile
import unittest
from build_bengaluru_map import pilot_points,pilot_bounds,extraction_bounds,covers,inspect_header,tile_layers,tile_xy


class MapBuildTests(unittest.TestCase):
    def test_seed_coverage(self):
        points,count=pilot_points()
        self.assertGreaterEqual(count,4)
        b=pilot_bounds(points)
        self.assertTrue(covers(b,points))
        self.assertLess(b[2]-b[0],.3)
        self.assertLess(b[3]-b[1],.3)
        self.assertFalse(covers(b,[(78,13.4)]))

    def test_extract_bbox_survives_cli_truncation(self):
        # Reproduce Go's ParseFloat -> int32(value * 1e7) conversion.
        def cli_bounds(b):
            return [int(float(f"{x:.7f}") * 1e7)/1e7 for x in b]
        failed=[77.54,12.91,77.64,13.04]
        corners=[tuple(failed[:2]),tuple(failed[2:])]
        self.assertEqual(cli_bounds(failed)[3],13.0399999)
        self.assertFalse(covers(cli_bounds(failed),corners))
        points,_=pilot_points()
        for b in (failed,pilot_bounds(points),[-77.64,-13.04,-77.54,-12.91]):
            with self.subTest(bounds=b):
                padded=extraction_bounds(b)
                actual=cli_bounds(padded)
                self.assertTrue(covers(actual,[tuple(b[:2]),tuple(b[2:])]))
                for original,expanded in zip(b,padded):
                    self.assertAlmostEqual(abs(original-expanded),2e-7,places=12)
        self.assertTrue(covers(cli_bounds(extraction_bounds(pilot_bounds(points))),points))
        # The coverage predicate still rejects a genuine inward boundary.
        self.assertFalse(covers([77.55,12.91,77.64,13.04],corners))

    def test_header(self):
        # Construct the complete fixed header in specification field order,
        # independently of the parser's numeric offsets. Distinct sentinel
        # values for compression, zooms and center catch shifted field reads.
        h=struct.pack("<7sB11Q6B4iB2i",
                      b"PMTiles",3,
                      127,1,128,1,129,0,129,1,1,1,1,
                      1,2,2,1,3,15,
                      775000000,129000000,777000000,131000000,
                      13,776000000,130000000)
        self.assertEqual(len(h),127)
        with tempfile.TemporaryDirectory() as d:
            p=Path(d)/"x.pmtiles";p.write_bytes(h+b"abc")
            self.assertEqual(inspect_header(p),([77.5,12.9,77.7,13.1],3,15))
            for offset,value in [(7,2),(99,2),(100,13),(101,14)]:
                with self.subTest(offset=offset):
                    bad=bytearray(h);bad[offset]=value;p.write_bytes(bad+b"abc")
                    with self.assertRaises(ValueError):inspect_header(p)
            # The previous test fixture encoded fields one byte too late.
            shifted=bytearray(127);shifted[:8]=b"PMTiles\x03"
            shifted[100:103]=bytes([1,0,15])
            struct.pack_into("<4i",shifted,103,775000000,129000000,777000000,131000000)
            p.write_bytes(shifted)
            with self.assertRaises(ValueError):inspect_header(p)
            # Archive section bounds must still be enforced.
            p.write_bytes(h+b"ab")
            with self.assertRaises(ValueError):inspect_header(p)

    def test_tile_wire(self):
        # layer "roads", one feature (empty for this parser-only fixture).
        layer=b"\x0a\x05roads\x12\x00"
        data=b"\x1a"+bytes([len(layer)])+layer
        self.assertEqual(tile_layers(data),{"roads":1})
        self.assertEqual(tile_layers(gzip.compress(data)),{"roads":1})
        with self.assertRaises(ValueError):tile_layers(b"\x1a\x09x")
        x,y=tile_xy(77.6,12.9)
        self.assertTrue(0<=x<32768 and 0<=y<32768)


if __name__=="__main__":unittest.main()
