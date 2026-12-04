# WODEC Explorer

A demo of WODEC, Trameter's place codes: type a location and explore it.

A static page with no server: the data is in `data/` as small JSON files, fetched as you type. It holds the
best-known places worldwide (levels 1 and 2 of the destination list, about 151,000 places).

Built by `tools/wodec_public_demo_export.py` in the Trameter_creators repository.

## Sources and credits
- GeoNames (CC BY 4.0): names, coordinates, population, time zones, states
- Wikidata (CC0): descriptions and Wikidata ids
- US Census Bureau (public domain): ZIP code areas (ZCTAs) and Census codes; USGS GNIS ids
- OurAirports (public domain): airports
- GeoNames (CC BY 4.0): train and metro stations
- Public transport timetables (GTFS), found through the Mobility Database: only feeds under a standard open licence
  (CC BY, CC0, Etalab 2.0, OGL v3, ODC-BY); every publisher and its licence is listed in `data/meta.json` and on the page
  Travel times between nearby places are measured by Trameter from those same timetables (direct trips only).
- Map tiles © OpenStreetMap contributors
