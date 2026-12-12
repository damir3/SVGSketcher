//! Error-bounded cubic fitting of the already trimmed parallel contour.
use super::*;
use crate::CubicBezier;
use std::collections::{BTreeMap, BTreeSet};
pub(super) const TOLERANCE: f64 = 0.05;
#[derive(Clone, Copy)]
pub(super) struct Piece {
    pub start: usize,
    pub end: usize,
    pub curve: CubicBezier,
}
#[derive(Clone, Copy)]
struct Candidate {
    curve: CubicBezier,
    error: f64,
    split: usize,
}
fn second(b: &CubicBezier, u: f64) -> Point2 {
    let p0 = (b[2] - b[1] * 2.0 + b[0]) * (6.0 * (1.0 - u));
    let p1 = (b[3] - b[2] * 2.0 + b[1]) * (6.0 * u);
    p0 + p1
}
// Keep the reference's operation order: Newton refinement feeds rounding back into
// subsequent iterations, so algebraic regrouping can change the fitted partition.
fn evaluate(b: &CubicBezier, u: f64) -> Point2 {
    let v = 1.0 - u;
    let uu = u * u;
    let vv = v * v;
    b[0] * vv * v + b[1] * (3.0 * vv * u) + b[2] * (3.0 * v * uu) + b[3] * uu * u
}
fn derivative(b: &CubicBezier, u: f64) -> Point2 {
    let v = 1.0 - u;
    let uu = u * u;
    let vv = v * v;
    (b[1] - b[0]) * (3.0 * vv) + (b[2] - b[1]) * (6.0 * v * u) + (b[3] - b[2]) * (3.0 * uu)
}
fn generate(
    nodes: &[Node],
    start: usize,
    end: usize,
    params: &[f64],
    length: f64,
    previous: Option<&CubicBezier>,
) -> CubicBezier {
    let a = &nodes[start];
    let b = &nodes[end];
    let chord = b.p - a.p;
    let fixed_a = a.corner || a.t.dot(nodes[start + 1].p - a.p) < 0.0;
    let fixed_b = b.corner || b.t.dot(b.p - nodes[end - 1].p) < 0.0;
    let (mut c00, mut c01, mut c11, mut x0, mut x1) = (0.0, 0.0, 0.0, 0.0, 0.0);
    for (j, &u) in params.iter().enumerate() {
        let v = 1.0 - u;
        let b1 = 3.0 * v * v * u;
        let b2 = 3.0 * v * u * u;
        let aa = a.t * b1;
        let bb = b.t * (-b2);
        let rhs = (nodes[start + j].p - a.p) - chord * (b2 + u * u * u);
        // After the initial chord fit, Newton reparameterization can absorb
        // tangential error. Favor normal error, retaining a small isotropic
        // term to keep the solve well conditioned on nearly straight runs.
        let tangent = previous.map(|prev| unit(derivative(prev, u)));
        let metric = |v: Point2, w: Point2| {
            let dot = v.dot(w);
            match tangent {
                Some(t) => v.cross(t) * w.cross(t) + 0.02 * dot,
                None => dot,
            }
        };
        c00 += metric(aa, aa);
        c01 += metric(aa, bb);
        c11 += metric(bb, bb);
        x0 += metric(aa, rhs);
        x1 += metric(bb, rhs);
    }
    let det = c00 * c11 - c01 * c01;
    let mut alpha = if fixed_a {
        0.0
    } else if fixed_b {
        x0 / c00
    } else {
        (x0 * c11 - x1 * c01) / det
    };
    let mut beta = if fixed_b {
        0.0
    } else if fixed_a {
        x1 / c11
    } else {
        (x1 * c00 - x0 * c01) / det
    };
    let fallback = chord.scaled_length() / 3.0;
    if !fixed_a && (!alpha.is_finite() || alpha <= 1e-12) {
        alpha = fallback;
    }
    if !fixed_b && (!beta.is_finite() || beta <= 1e-12) {
        beta = fallback;
    }
    alpha = alpha.min(length * 0.75);
    beta = beta.min(length * 0.75);
    [a.p, a.p + a.t * alpha, b.p - b.t * beta, b.p]
}
// Each restricted cubic is compared with a straight cubic on its reference chord.
// Convex-hull containment bounds the Hausdorff deviation in both directions.
fn deviation(curve: &CubicBezier, nodes: &[Node], start: usize, params: &[f64]) -> (f64, usize) {
    let mut error = 0.0;
    let mut split = (params.len() - 1) / 2;
    for j in 0..params.len() - 1 {
        let u = params[j];
        let v = params[j + 1];
        let du = (v - u) / 3.0;
        let a = nodes[start + j].p;
        let b = nodes[start + j + 1].p;
        let p = evaluate(curve, u);
        let q = evaluate(curve, v);
        let delta = sub(b, a);
        let controls = [
            p,
            step(p, derivative(curve, u), du),
            step(q, derivative(curve, v), -du),
            q,
        ];
        for (k, &pt) in controls.iter().enumerate() {
            let fraction = if k == 0 {
                0.0
            } else if k == 3 {
                1.0
            } else {
                (dot(sub(pt, a), delta) / dot(delta, delta).max(1e-24)).clamp(0.0, 1.0)
            };
            let d = dist(pt, step(a, delta, fraction));
            if d > error {
                error = d;
                split = j + usize::from(k > 1);
            }
        }
    }
    (error, split)
}
struct Fitter<'a> {
    nodes: &'a [Node],
    cache: BTreeMap<(usize, usize), Candidate>,
}
impl Fitter<'_> {
    fn approximate(&mut self, start: usize, end: usize) -> Candidate {
        if let Some(&value) = self.cache.get(&(start, end)) {
            return value;
        }
        let nodes = self.nodes;
        let mut params = vec![0.0];
        for i in start + 1..=end {
            params.push(params.last().unwrap() + dist(nodes[i].p, nodes[i - 1].p));
        }
        let length = *params.last().unwrap();
        if length < 1e-12 {
            return Candidate {
                curve: [nodes[start].p, nodes[start].p, nodes[end].p, nodes[end].p],
                error: 0.0,
                split: 1,
            };
        }
        let a = &nodes[start];
        let b = &nodes[end];
        let delta = sub(b.p, a.p);
        let length2 = dot(delta, delta);
        let distance = |pt: Point2| {
            dist(
                pt,
                step(
                    a.p,
                    delta,
                    (dot(sub(pt, a.p), delta) / length2.max(1e-24)).clamp(0.0, 1.0),
                ),
            )
        };
        let chord_length = length2.sqrt();
        let line_curve = [
            a.p,
            step(
                a.p,
                a.t,
                if a.corner || dot(a.t, delta) < 0.0 {
                    0.0
                } else {
                    chord_length / 3.0
                },
            ),
            step(
                b.p,
                b.t,
                if b.corner || dot(b.t, delta) < 0.0 {
                    0.0
                } else {
                    -chord_length / 3.0
                },
            ),
            b.p,
        ];
        let line_error = nodes[start..=end]
            .iter()
            .map(|n| distance(n.p))
            .fold(0.0_f64, f64::max)
            + distance(line_curve[1]).max(distance(line_curve[2]));
        if chord_length > 1e-12 && line_error <= TOLERANCE {
            let value = Candidate {
                curve: line_curve,
                error: line_error,
                split: (end - start) / 2,
            };
            self.cache.insert((start, end), value);
            return value;
        }
        for u in &mut params {
            *u /= length;
        }
        let mut best = Candidate {
            curve: [nodes[start].p; 4],
            error: f64::INFINITY,
            split: (end - start) / 2,
        };
        let mut stalled = 0;
        let mut previous_error = f64::INFINITY;
        let mut prev = None;
        for iteration in 0..64 {
            let curve = generate(nodes, start, end, &params, length, prev.as_ref());
            prev = Some(curve);
            let (error, split) = deviation(&curve, nodes, start, &params);
            if error < best.error {
                best = Candidate {
                    curve,
                    error,
                    split,
                };
            }
            if error <= TOLERANCE {
                let value = Candidate {
                    curve,
                    error,
                    split,
                };
                self.cache.insert((start, end), value);
                return value;
            }
            if iteration >= 6 && best.error >= previous_error * 0.9999 {
                stalled += 1;
            } else {
                stalled = 0;
            }
            previous_error = best.error;
            if stalled >= 3 || end - start == 1 {
                break;
            }
            let mut next = vec![0.0];
            for j in 1..params.len() - 1 {
                let u = params[j];
                let p = sub(evaluate(&curve, u), nodes[start + j].p);
                let d = derivative(&curve, u);
                let den = dot(d, d) + dot(p, second(&curve, u));
                let candidate = if den.abs() > 1e-20 {
                    u - dot(p, d) / den
                } else {
                    u
                };
                // Allow motion across several old sample intervals while preserving
                // the ordering required by the two-sided deviation bound.
                next.push(candidate.clamp(*next.last().unwrap(), 1.0));
            }
            next.push(1.0);
            params = next;
        }
        if end - start == 1 {
            for _ in 0..48 {
                if deviation(&best.curve, nodes, start, &[0.0, 1.0]).0 <= TOLERANCE {
                    break;
                }
                best.curve[1] = step(best.curve[1], sub(best.curve[0], best.curve[1]), 0.5);
                best.curve[2] = step(best.curve[2], sub(best.curve[3], best.curve[2]), 0.5);
            }
            if deviation(&best.curve, nodes, start, &[0.0, 1.0]).0 > TOLERANCE {
                best.curve[1] = best.curve[0];
                best.curve[2] = best.curve[3];
            }
            best.error = deviation(&best.curve, nodes, start, &[0.0, 1.0]).0;
            best.split = 1;
        }
        self.cache.insert((start, end), best);
        best
    }
    // A failed pairwise merge can still leave room to replace three cubics
    // with two. Move the join toward the side with the smaller error, keeping
    // the search bounded for interactive previews.
    fn refit_pair(&mut self, pieces: &[Piece]) -> Option<[Piece; 2]> {
        let [first, middle, last, ..] = pieces else {
            return None;
        };
        let start = first.start;
        let end = last.end;
        let mut lo = middle.start;
        let mut hi = middle.end;
        for _ in 0..5 {
            if hi <= lo + 1 {
                break;
            }
            let mid = (lo + hi) / 2;
            let a = self.approximate(start, mid);
            let b = self.approximate(mid, end);
            if a.error <= TOLERANCE && b.error <= TOLERANCE {
                return Some([
                    Piece {
                        start,
                        end: mid,
                        curve: a.curve,
                    },
                    Piece {
                        start: mid,
                        end,
                        curve: b.curve,
                    },
                ]);
            }
            if a.error > b.error {
                hi = mid;
            } else {
                lo = mid;
            }
        }
        None
    }
    fn fit(&mut self, start: usize, end: usize, result: &mut Vec<Piece>) {
        let best = self.approximate(start, end);
        if best.error <= TOLERANCE {
            result.push(Piece {
                start,
                end,
                curve: best.curve,
            });
            return;
        }
        let count = end - start;
        let split = start + best.split.clamp(count.div_ceil(4), count * 3 / 4);
        self.fit(start, split, result);
        self.fit(split, end, result);
    }
}
pub(super) fn fit(nodes: &[Node], closed: bool) -> Vec<Piece> {
    if nodes.len() < 2 {
        return vec![];
    }
    let mut fitter = Fitter {
        nodes,
        cache: BTreeMap::new(),
    };
    let mut result = vec![];
    let mut protected: BTreeSet<_> = nodes
        .iter()
        .enumerate()
        .filter_map(|(i, n)| (n.corner && i > 0 && i < nodes.len() - 1).then_some(i))
        .collect();
    if closed && nodes.len() > 2 && nodes.iter().any(|n| dist(n.p, nodes[0].p) > 1e-12) {
        for q in 1..4 {
            protected.insert(((nodes.len() - 1) * q / 4).clamp(1, nodes.len() - 2));
        }
    }
    let mut start = 0;
    for end in protected
        .iter()
        .copied()
        .chain(std::iter::once(nodes.len() - 1))
    {
        // Compact each run independently so neither type of merge can cross
        // a protected corner or a closed-loop quarter boundary.
        let first = result.len();
        fitter.fit(start, end, &mut result);
        let mut i = first;
        while i + 1 < result.len() {
            let a = result[i].start;
            let b = result[i + 1].end;
            let best = fitter.approximate(a, b);
            if best.error <= TOLERANCE {
                result.splice(
                    i..i + 2,
                    [Piece {
                        start: a,
                        end: b,
                        curve: best.curve,
                    }],
                );
            } else if let Some(pair) = fitter.refit_pair(&result[i..]) {
                result.splice(i..i + 3, pair);
            } else {
                i += 1;
                continue;
            }
            i = i.saturating_sub(2).max(first);
        }
        start = end;
    }
    result
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn an_exact_cubic_needs_one_segment() {
        let curve = [p(0.0, 0.0), p(0.0, 100.0), p(100.0, 100.0), p(100.0, 0.0)];
        let nodes: Vec<_> = (0..=128)
            .map(|i| {
                let t = i as f64 / 128.0;
                Node {
                    p: spline::evaluate_bezier(&curve, t),
                    t: unit(spline::derivative_bezier(&curve, t)),
                    n: p(0.0, 1.0),
                    corner: false,
                }
            })
            .collect();
        let pieces = fit(&nodes, false);
        assert_eq!(pieces.len(), 1);
        assert_eq!(pieces[0].curve[0], nodes[0].p);
        assert_eq!(pieces[0].curve[3], nodes[128].p);
    }
    #[test]
    fn a_protected_corner_keeps_zero_handles() {
        let nodes = [
            Node {
                p: p(0.0, 0.0),
                t: p(1.0, 0.0),
                n: p(0.0, 1.0),
                corner: false,
            },
            Node {
                p: p(10.0, 0.0),
                t: p(1.0, 0.0),
                n: p(0.0, 1.0),
                corner: true,
            },
            Node {
                p: p(10.0, 10.0),
                t: p(0.0, 1.0),
                n: p(-1.0, 0.0),
                corner: false,
            },
        ];
        let pieces = fit(&nodes, false);
        assert_eq!(pieces.len(), 2);
        assert_eq!(pieces[0].curve[2], nodes[1].p);
        assert_eq!(pieces[1].curve[1], nodes[1].p);
    }
}

#[cfg(test)]
mod closed_tests {
    use super::*;
    #[test]
    fn a_small_closed_loop_does_not_collapse_to_a_line() {
        for radius in [0.01, 10.0] {
            let nodes: Vec<_> = (0..=128)
                .map(|i| {
                    let a = i as f64 * std::f64::consts::TAU / 128.0;
                    Node {
                        p: polar(radius, a),
                        t: p(-a.sin(), a.cos()),
                        n: polar(1.0, a),
                        corner: false,
                    }
                })
                .collect();
            let pieces = fit(&nodes, true);
            assert!((4..=8).contains(&pieces.len()));
            let samples: Vec<_> = pieces
                .iter()
                .flat_map(|piece| {
                    (0..32).map(move |i| spline::evaluate_bezier(&piece.curve, i as f64 / 32.0))
                })
                .collect();
            let area: f64 = samples
                .iter()
                .enumerate()
                .map(|(i, a)| {
                    let b = samples[(i + 1) % samples.len()];
                    a.x * b.y - a.y * b.x
                })
                .sum::<f64>()
                / 2.0;
            assert!(area > std::f64::consts::PI * radius * radius * 0.8);
        }
    }
    #[test]
    fn duplicate_samples_collapse_to_one_finite_segment() {
        let nodes = vec![
            Node {
                p: p(5.0, 7.0),
                t: p(1.0, 0.0),
                n: p(0.0, 1.0),
                corner: false,
            };
            128
        ];
        let pieces = fit(&nodes, false);
        assert_eq!(pieces.len(), 1);
        for pt in pieces[0].curve {
            assert_eq!(pt, p(5.0, 7.0));
        }
    }
    #[test]
    fn tiny_open_interval_remains_one_finite_cubic() {
        let nodes = [
            Node {
                p: p(0.0, 0.0),
                t: p(1.0, 0.0),
                n: p(0.0, 1.0),
                corner: false,
            },
            Node {
                p: p(1e-9, 0.0),
                t: p(1.0, 0.0),
                n: p(0.0, 1.0),
                corner: false,
            },
        ];
        let pieces = fit(&nodes, false);
        assert_eq!(pieces.len(), 1);
        assert!(pieces[0]
            .curve
            .iter()
            .all(|pt| pt.x.is_finite() && pt.y.is_finite()));
    }
}
