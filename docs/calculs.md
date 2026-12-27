# Sky geometry notes

My reference notes for Starl's FOV, alignment score, and satellite animation calculations (azimuth/elevation to screen position).

(AI formatted version of my raw notes)

## Model

- Circular field of view centered on the antenna direction.
- Default opening : 110° (Standard antenna's published FOV in the [Starlink specification sheet](https://starlink.com/public-files/specification_sheet_standard.pdf)).
- Directions lie on a unit sphere. Satellite distance is not represented by the sphere's radius.
- The cone is a geometric approximation, not the exact radio beam model.
- "quality" is an alignment score, not measured signal quality.

## Coordinate conventions

- Axis :
  - `X` East
  - `Y` Up, toward the zenith
  - `Z` North
- Azimuth (clockwise when viewed from above) :
  - north `0°`
  - east `90°`
  - south `180°`
  - west `270°`
- Elevation :
  - horizon `0°`
  - zenith `90°`.
- Input angles : degrees.
- Trig functions : radians.

## Azimuth/elevation to unit vector

With `az` and `el` in radians:

```text
x = cos(el) × sin(az)
y = sin(el)
z = cos(el) × cos(az)
```

`sin(el)` is the vertical component
`cos(el)` is the horizontal component split between east-west and north-south by the azimuth.

Sanity checks:

| Direction | Azimuth | Elevation | Expected vector |
|---|---:|---:|---|
| North | `0°` | `0°` | `(0, 0, 1)` |
| East | `90°` | `0°` | `(1, 0, 0)` |
| South | `180°` | `0°` | `(0, 0, -1)` |
| West | `270°` | `0°` | `(-1, 0, 0)` |
| Zenith | Any | `90°` | `(0, 1, 0)` |

The result is unit length in exact arithmetic:

```text
x² + y² + z² = cos²(el) × [sin²(az) + cos²(az)] + sin²(el) = 1
```

The implementation normalizes it anyway to limit rounding effects. At the zenith, azimuth is not uniquely defined: every azimuth refers to the same direction.

## FOV test

| Symbol | Meaning |
|---|---|
| `s` | Unit direction toward the satellite |
| `d` | Unit antenna direction |
| `theta` | Angular separation between them |
| `h` | Cone half-angle |
| `a` | Alignment: `s · d` |
| `c` | Threshold: `cos(h)` |

```text
a = s · d = sx × dx + sy × dy + sz × dz = cos(theta)
c = cos(h)

inside_fov = (elevation > 0°) and (a > c)
```

For `h = 55°`, `c ≈ 0.5736`.

A tilted cone can extend below the horizon, so horizon check is needed in addition of the dot-product test.

Cosine decreases over `[0°, 180°]`, so comparing `a > cos(h)` is equivalent to comparing `theta < h`.

`acos(clamp(a, -1, 1))` to handle rounding errors.

Strict `>`, not `>=`. The exact edge is excluded (but it does not prevent numerical flicker near the threshold).

## Alignment score

Intended display range: `0` at the cone edge, `1` on the axis.

```text
q = clamp((a - c) / (1 - c), 0, 1)
```

`clamp` bounds the result to `[0, 1]`. A zero half-angle would give `c = 1` and a zero denominator. The backend also floors the denominator at `1e-9`.

Values for a 55° half-angle:

| Offset from axis | Alignment `a` | Score `q` |
|---|---:|---:|
| `0°`, on axis | `1.0000` | `1.0000` |
| `27.5°`, halfway in angle | `0.8870` | `0.7350` |
| About `38.1°` | `0.7868` | `0.5000` |
| `55°`, at the edge | `0.5736` | `0.0000` |

That point is excluded by the strict FOV test. A positive score does not override the horizon check.

## Direction interpolation: SLERP

Reason for interpolating vectors rather than angles : basic azimuth interpolation from `350°` to `10°` passes through `180°`, taking the long way around instead of crossing north.

For unit directions `v0`, `v1` and `alpha ∈ [0, 1]`:

```text
theta = acos(clamp(v0 · v1, -1, 1))

v(alpha) = sin((1 - alpha) × theta) / sin(theta) × v0
         + sin(alpha × theta) / sin(theta) × v1
```

For `0 < theta < pi`, this follows the shortest great-circle arc, stays on the unit sphere, and reaches the endpoints at `alpha = 0` and `alpha = 1`. Angular speed is constant within each sample interval when `alpha` advances linearly in time.

Edge cases found during implementation :

- **Nearly identical directions :** small `sin(theta)`
  - the implementation uses normalized linear interpolation instead.
- **Opposite directions :** no unique shortest arc. 
  - The linear fallback does not guarantee continuity, and its midpoint can be the zero vector before normalization. Not expected for valid points within the same 55° half-angle cone: their separation cannot exceed 110°.

SLERP approximates the path between samples. Inconsistent positions or large gaps still need to be rejected.

## Cone boundary

Same axis `d` and half-angle `h` as the satellite filter.

The implementation builds an orthonormal basis `u, v` perpendicular to `d`, using cross products with a reference axis that is not nearly parallel to `d` (to avoids a bug caused by near-zero cross product when the antenna points toward the zenith).

```text
p(phi) = cos(h) × d + sin(h) × [cos(phi) × u + sin(phi) × v]
phi ∈ [0, 2 × pi]
```

Useful invariants :

```text
|p(phi)|² = cos²(h) + sin²(h) = 1
p(phi) · d = cos(h)
```

Every point is on the unit sphere and exactly `h` away from the axis. The frontend samples the circle and repeats the first point at the end to close it.

This is the boundary of the **full cone**. The admissible satellite region is its intersection with the sky above the horizon.

For the obstruction map, a shared 3D convention is necessary but not sufficient. Its source reference frame and projection parameters also matter: center, radius, and minimum elevation.

## Color and opacity

| Score | Color |
|---|---|
| `0` | Red |
| `0.5` | Yellow |
| `1` | Green |

Shader interpolation:

- `0 ≤ q ≤ 0.5`: red to yellow, blend factor `2 × q`.
- `0.5 < q ≤ 1`: yellow to green, blend factor `2 × q - 1`.

Both branches meet at yellow, so the color is continuous.

At render time, the frontend ecomputes the score from the interpolated direction. This keeps color consistent with the displayed position, even though `sampleTrack` also interpolates the scores received from the backend.

Opacity is separate: satellites fade near the cone edge and at segment endpoints. A score of zero maps to red, but the exact edge is invisible because of the filter and fade. No expectation of bright red points sitting on the boundary.

## Timing and sample validity

For a render time `t`, the frontend finds the enclosing samples at `t0` and `t1`:

```text
dt = t1 - t0
alpha = clamp((t - t0) / dt, 0, 1)
```

At the time midpoint, `alpha = 0.5`, giving the midpoint of the SLERP arc.

- track timestamps are Unix **seconds**.
- Frontend `tEntryMs` and `tExitMs` are **milliseconds**

`sampleTrack` rejects the sample before dividing when :

- The requested time is non-finite or outside the track's time range.
- The track has fewer than two points.
- `dt` is non-finite, zero, or negative.
- The gap exceeds `2.000001` seconds: a two-second limit with a small numerical tolerance.

Invalid timing returns no position rather than forcing `alpha = 0` and freezing on a misleading point. The search assumes samples are sorted by increasing timestamp.

The renderer also checks the segment window `[t_entry, t_exit]`, with no extrapolation beyond it. These bounds are the first and last retained samples, not necessarily the exact physical cone crossings:

- When a crossing is found, the backend refines it and retains a point just inside.
- If the search stops because of missing data or its time limit, the segment can be truncated.

The animation clock uses `performance.now()` with gradual corrections from server snapshots. This smooths timing across network updates.

## Domain

Backend and frontend shared conventions :

- East-up-north coordinates.
- The half-angle supplied by the backend, with 55° as the default.
- Both the cone and horizon conditions.
- The alignment-score formula.

- Geometry determines direction.
- SLERP fills in motion between samples
- Color represents alignment.

## Code references

| Area | Implementation |
|---|---|
| Angles to vectors | [`geometry.py`](../backend/app/tracking/geometry.py), [`skyMath.ts`](../frontend/src/renderers/skyMath.ts) |
| FOV filter, score, and segments | [`tle.py`](../backend/app/tracking/tle.py) |
| SLERP and cone boundary | [`skyMath.ts`](../frontend/src/renderers/skyMath.ts) |
| Clock, temporal interpolation, and opacity | [`satelliteAnimation.ts`](../frontend/src/renderers/satelliteAnimation.ts) |
| Display windows and render preparation | [`skyScene.ts`](../frontend/src/skyScene.ts) |
| Satellite palette | [`commands.ts`](../frontend/src/renderers/skyView/commands.ts) |

Related tests: [`test_satellite_tracking.py`](../tests/test_satellite_tracking.py) for axes and score remapping; [`satelliteAnimation.test.js`](../frontend/src/satelliteAnimation.test.js) for interpolation, clock behavior, and fades.
