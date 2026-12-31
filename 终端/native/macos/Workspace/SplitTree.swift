import Foundation

// Partition in integral device pixels. Children never overlap, even at odd
// Retina sizes. Only the active tab's leaves have a compositing destination.
final class SplitTree {
    struct Divider {
        let node: SplitTree
        let bounds, bar: CGRect
        let vertical: Bool

        func move(to point: CGPoint) {
            let total = vertical ? bounds.width : bounds.height
            let p = vertical ? point.x - bounds.minX : point.y - bounds.minY
            node.ratio = min(0.95, max(0.05, p / total))
        }
    }

    private enum Kind {
        case pane(Int)
        case split(Bool, SplitTree, SplitTree)
    }
    private var kind: Kind
    private var ratio = 0.5
    init(_ id: Int) { kind = .pane(id) }

    var ids: [Int] {
        switch kind {
        case .pane(let id): return [id]
        case let .split(_, first, second): return first.ids + second.ids
        }
    }

    func insert(_ id: Int, nextTo active: Int, direction: ghostty_action_split_direction_e) {
        switch kind {
        case .pane(let current):
            guard current == active else { return }
            let vertical = direction == GHOSTTY_SPLIT_DIRECTION_RIGHT || direction == GHOSTTY_SPLIT_DIRECTION_LEFT
            let before = direction == GHOSTTY_SPLIT_DIRECTION_LEFT || direction == GHOSTTY_SPLIT_DIRECTION_UP
            kind = .split(vertical, SplitTree(before ? id : current), SplitTree(before ? current : id))
            ratio = 0.5
        case let .split(_, first, second):
            first.insert(id, nextTo: active, direction: direction)
            second.insert(id, nextTo: active, direction: direction)
        }
    }

    // Return the surviving subtree so callers can collapse a single-child branch.
    func removing(_ id: Int) -> SplitTree? {
        switch kind {
        case .pane(let current): return current == id ? nil : self
        case let .split(axis, first, second):
            guard let left = first.removing(id) else { return second }
            guard let right = second.removing(id) else { return first }
            kind = .split(axis, left, right)
            return self
        }
    }

    func equalize() {
        guard case let .split(_, left, right) = kind else { return }
        ratio = 0.5
        left.equalize(); right.equalize()
    }

    func layout(_ rect: CGRect, scale: Double, frames: inout [Int: CGRect], dividers: inout [Divider]) {
        switch kind {
        case .pane(let id): frames[id] = rect
        case let .split(vertical, first, second):
            let total = vertical ? rect.width : rect.height
            let thickness = max(1, scale.rounded())
            guard total >= thickness + 2 else { return }
            let available = total - thickness
            let minimum = min(48 * scale, floor(available / 2))
            let length = min(available - minimum, max(minimum, (available * ratio).rounded()))
            let edge: CGRectEdge = vertical ? .minXEdge : .minYEdge
            let (a, rest) = rect.divided(atDistance: length, from: edge)
            let (bar, b) = rest.divided(atDistance: thickness, from: edge)
            dividers.append(Divider(node: self, bounds: rect, bar: bar, vertical: vertical))
            first.layout(a, scale: scale, frames: &frames, dividers: &dividers)
            second.layout(b, scale: scale, frames: &frames, dividers: &dividers)
        }
    }

    func adjacent(to id: Int, direction: ghostty_action_goto_split_e, frames: [Int: CGRect]) -> Int? {
        let order = ids
        guard let index = order.firstIndex(of: id) else { return nil }
        if direction == GHOSTTY_GOTO_SPLIT_NEXT { return order[(index + 1) % order.count] }
        if direction == GHOSTTY_GOTO_SPLIT_PREVIOUS { return order[(index + order.count - 1) % order.count] }
        guard let from = frames[id] else { return nil }
        return frames.compactMap { key, to -> (Int, CGFloat)? in
            let x = to.midX - from.midX, y = to.midY - from.midY
            let forward, side: CGFloat
            switch direction {
            case GHOSTTY_GOTO_SPLIT_UP: forward = -y; side = x
            case GHOSTTY_GOTO_SPLIT_DOWN: forward = y; side = x
            case GHOSTTY_GOTO_SPLIT_LEFT: forward = -x; side = y
            default: forward = x; side = y
            }
            guard forward > 0 else { return nil }
            return (key, forward + abs(side) * 2)
        }.min { $0.1 < $1.1 }?.0
    }
}
