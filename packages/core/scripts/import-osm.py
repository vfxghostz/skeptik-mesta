"""Capture the small OpenStreetMap area shown in the demo.

The output omits editor metadata and retains only map geometry and attribution.
Run once when updating the scenario data. The application reads the local result.
"""

import argparse
import json
from pathlib import Path
from urllib.request import Request, urlopen
from xml.etree import ElementTree


WEST, SOUTH, EAST, NORTH = 76.784, 43.198, 76.801, 43.216
URL = f"https://api.openstreetmap.org/api/0.6/map?bbox={WEST},{SOUTH},{EAST},{NORTH}"
HIGHWAYS = {
    "trunk", "trunk_link", "primary", "primary_link", "secondary", "secondary_link",
    "tertiary", "tertiary_link", "residential", "unclassified", "living_street", "service",
    "pedestrian", "footway", "path", "cycleway", "steps", "construction",
}
ROUTE_WAY_IDS = {"637941310", "637941579", "637936809", "1144242778", "1368603869"}


def feature_collection(features):
    return {"type": "FeatureCollection", "features": features}


def feature(kind, coordinates, properties):
    return {
        "type": "Feature",
        "geometry": {"type": kind, "coordinates": coordinates},
        "properties": properties,
    }


def snapshot(root, as_of):
    nodes = {
        item.get("id"): [round(float(item.get("lon")), 6), round(float(item.get("lat")), 6)]
        for item in root.findall("node")
    }
    roads, buildings, route_ways = [], [], {}
    for way in sorted(root.findall("way"), key=lambda item: int(item.get("id"))):
        properties = {tag.get("k"): tag.get("v") for tag in way.findall("tag")}
        way_id = way.get("id")
        refs = [node.get("ref") for node in way.findall("nd")]
        if len(refs) < 2 or any(ref not in nodes for ref in refs):
            continue
        coords = [nodes[ref] for ref in refs]
        highway = properties.get("highway")
        if highway in HIGHWAYS:
            name = properties.get("name:ru") or properties.get("name") or ""
            roads.append(feature("LineString", coords, {"id": way_id, "name": name, "kind": highway}))
        if properties.get("building") not in (None, "no") and len(coords) >= 4 and refs[0] == refs[-1]:
            buildings.append(feature("Polygon", [coords], {"id": way_id}))
        if way_id in ROUTE_WAY_IDS:
            route_ways[way_id] = [{"id": ref, "coordinates": nodes[ref]} for ref in refs]

    if not roads or route_ways.keys() != ROUTE_WAY_IDS:
        raise ValueError("OpenStreetMap response is incomplete for this scenario")

    return {
        "version": 1,
        "asOf": as_of,
        "sourceUrl": URL,
        "attribution": "© OpenStreetMap contributors",
        "license": "ODbL-1.0",
        "licenseUrl": "https://www.openstreetmap.org/copyright",
        "roads": feature_collection(roads),
        "buildings": feature_collection(buildings),
        "routeWays": route_ways,
    }


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--as-of", required=True, help="Snapshot date in YYYY-MM-DD format")
    args = parser.parse_args()
    request = Request(URL, headers={"User-Agent": "SkeptikMesta/0.1 local demonstrator"})
    with urlopen(request, timeout=30) as response:
        root = ElementTree.fromstring(response.read())
    data = snapshot(root, args.as_of)
    destination = Path(__file__).resolve().parents[1] / "data" / "alatau-osm.v1.json"
    destination.parent.mkdir(parents=True, exist_ok=True)
    destination.write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")
    print(f"{len(data['roads']['features'])} roads; {len(data['buildings']['features'])} building footprints")


if __name__ == "__main__":
    main()
