"""Deterministic checks, no external downloads."""
import gzip
from pathlib import Path
import struct
import tempfile
import unittest
from build_bengaluru_map import pilot_points,pilot_bounds,covers,inspect_header,tile_layers,tile_xy


class MapBuildTests(unittest.TestCase):
    def test_seed_coverage(self):
        points,count=pilot_points()
        self.assertGreaterEqual(count,4)
        b=pilot_bounds(points)
        self.assertTrue(covers(b,points))
        self.assertLess(b[2]-b[0],.3)
        self.assertLess(b[3]-b[1],.3)
        self.assertFalse(covers(b,[(78,13.4)]))

    def test_header(self):
        h=bytearray(127);h[:8]=b"PMTiles\x03";h[100:103]=bytes([1,0,15])
        struct.pack_into("<4i",h,103,775000000,129000000,777000000,131000000)
        with tempfile.TemporaryDirectory() as d:
            p=Path(d)/"x.pmtiles";p.write_bytes(h)
            self.assertEqual(inspect_header(p),([77.5,12.9,77.7,13.1],0,15))
            h[100]=2;p.write_bytes(h)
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
