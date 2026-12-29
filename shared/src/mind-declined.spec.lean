import «ways»

/-- The nodes are all there. -/
def holdsAll (nodes : Array String) (was next : Std.HashMap String String) : Prop :=
  ∀ x, was.get? x ≠ none ∨ next.get? x ≠ none → x ∈ nodes

/-- What each node hangs from in the map written: those left `out` as the board has them, the others as proposed. -/
def settled (was next : Std.HashMap String String) (out : Std.HashSet String) (x : String) : Option String :=
  if out.contains x then was.get? x else next.get? x

/-- On the board, going up from a node never leads back to it. -/
def noLoop (was : Std.HashMap String String) : Prop := ∀ x, ¬ onRing (fun y => was.get? y) x

/-- Nor does it in the map written. -/
def noRing (was next : Std.HashMap String String) (out : Std.HashSet String) : Prop :=
  ∀ x, ¬ onRing (settled was next out) x

/-- On the board, what a node hangs from is there (the centre hangs from ""). -/
def whole (was : Std.HashMap String String) : Prop :=
  ∀ x p, was.get? x = some p → p ≠ "" → was.get? p ≠ none

/-- It is in the map written, too. -/
def wholeWithout (was next : Std.HashMap String String) (out : Std.HashSet String) : Prop :=
  ∀ x p, settled was next out x = some p → p ≠ "" → settled was next out p ≠ none

/-- The nodes of a list, as a set. -/
def asSet (declined : Array String) : Std.HashSet String := Std.HashSet.ofList declined.toList

/-- Nothing but what is in the list is left out. -/
def onlyThese (declined : Array String) (out : Std.HashSet String) : Prop :=
  ∀ x, out.contains x = true → x ∈ declined

/-! What the loops of `mindDeclined` have done so far, for the proof. -/

/-- `out` holds the first `k` of the list and nothing else. -/
def firstOf (declined : Array String) (out : Std.HashSet String) (k : Nat) : Prop :=
  ∀ x, out.contains x = true ↔ ∃ j, j < k ∧ declined[j]! = x

/-- The whole list is left out, and more only when there was a reason to. -/
def leftOut (was next : Std.HashMap String String) (declined : Array String) (out : Std.HashSet String) : Prop :=
  (∀ x, x ∈ declined → out.contains x = true) ∧
  (noRing was next (asSet declined) → wholeWithout was next (asSet declined) → onlyThese declined out)

/-- Nothing is wrong with where `x` hangs, or with nothing left out because of it. -/
def isFine (was next : Std.HashMap String String) (out : Std.HashSet String) (x : String) : Prop :=
  (∀ p, settled was next out x = some p → p ≠ "" →
    settled was next out p ≠ none ∨ out.contains x = true ∧ was.get? p = none) ∧
  (out.contains x = false → ¬ onRing (settled was next out) x)

/-- Of the nodes from `i` on, round and round, all but the next `toLook` are fine. -/
def looked (nodes : Array String) (was next : Std.HashMap String String) (out : Std.HashSet String)
    (i toLook : Nat) : Prop :=
  ∀ d, toLook ≤ d → d < nodes.size → isFine was next out nodes[(i + d) % nodes.size]!

/-- What gets less with every node looked at, and with every one left out. -/
def toSettle (nodes : Array String) (out : Std.HashSet String) (toLook : Nat) : Nat :=
  notIn nodes out * (nodes.size + 1) + toLook

/-- The way up from `x` so far (`walkedUp`). -/
def wentUp (was next : Std.HashMap String String) (out : Std.HashSet String) (x «at» : String) (pastTop back : Bool)
    (steps : Nat) : Prop := walkedUp (settled was next out) x «at» pastTop back steps

theorem settled_node (nodes : Array String) (was next : Std.HashMap String String) (out : Std.HashSet String)
    (all : holdsAll nodes was next) (x : String) (h : settled was next out x ≠ none) : x ∈ nodes := by
  unfold settled at h
  split at h
  · exact all x (.inl h)
  · exact all x (.inr h)

theorem asSet_contains (declined : Array String) (x : String) : (asSet declined).contains x = true ↔ x ∈ declined := by
  simp [asSet, Std.HashSet.contains_ofList]

theorem firstOf_step (declined : Array String) (out : Std.HashSet String) (k : Nat) (h : firstOf declined out k) :
    firstOf declined (out.insert declined[k]!) (k + 1) := by
  intro x
  simp only [Std.HashSet.contains_insert, Bool.or_eq_true, beq_iff_eq, h x]
  constructor
  · rintro (e | ⟨j, hj, e⟩)
    · exact ⟨k, by omega, e⟩
    · exact ⟨j, by omega, e⟩
  · rintro ⟨j, hj, e⟩
    by_cases last : j = k
    · exact .inl (last ▸ e)
    · exact .inr ⟨j, by omega, e⟩

theorem leftOut_start (was next : Std.HashMap String String) (declined : Array String) (out : Std.HashSet String)
    (h : firstOf declined out declined.size) : leftOut was next declined out := by
  have iff : ∀ x, out.contains x = true ↔ x ∈ declined := by
    intro x
    rw [h x]
    constructor
    · rintro ⟨j, hj, rfl⟩
      rw [getElem!_pos declined j hj]
      exact Array.getElem_mem hj
    · intro hx
      obtain ⟨j, hj, e⟩ := Array.getElem_of_mem hx
      exact ⟨j, hj, by rw [getElem!_pos declined j hj, e]⟩
  exact ⟨fun x hx => (iff x).2 hx, fun _ _ x hx => (iff x).1 hx⟩

/-- One more left out, for a reason. -/
theorem leftOut_more (was next : Std.HashMap String String) (declined : Array String) (out : Std.HashSet String)
    (x : String) (h : leftOut was next declined out) (why : ¬ (noRing was next out ∧ wholeWithout was next out)) :
    leftOut was next declined (out.insert x) := by
  refine ⟨fun y hy => by simp [Std.HashSet.contains_insert, h.1 y hy], fun ring there => ?_⟩
  have only := h.2 ring there
  have same : settled was next out = settled was next (asSet declined) := by
    funext y
    have : out.contains y = (asSet declined).contains y := by
      rw [Bool.eq_iff_iff, asSet_contains]
      exact ⟨only y, h.1 y⟩
    simp only [settled, this]
  refine absurd ⟨?_, ?_⟩ why
  · intro y
    rw [same]
    exact ring y
  · intro y p
    rw [same]
    exact there y p

theorem looked_start (nodes : Array String) (was next : Std.HashMap String String) (out : Std.HashSet String) (i : Nat) :
    looked nodes was next out i nodes.size := fun d h h' => absurd h (by omega)

/-- One node on, round and round. -/
theorem looked_step (nodes : Array String) (was next : Std.HashMap String String) (out : Std.HashSet String)
    (i toLook : Nat) (hi : i < nodes.size) (pos : 0 < toLook) (h : looked nodes was next out i toLook)
    (fine : isFine was next out nodes[i]!) :
    looked nodes was next out (if i + 1 = nodes.size then 0 else i + 1) (toLook - 1) := by
  intro d hd hd'
  have on : ((if i + 1 = nodes.size then 0 else i + 1) + d) % nodes.size = (i + (d + 1)) % nodes.size := by
    split
    · rename_i e
      rw [show i + (d + 1) = nodes.size + d by omega, Nat.add_mod_left, Nat.zero_add]
    · rw [show i + 1 + d = i + (d + 1) by omega]
  rw [on]
  by_cases last : d + 1 = nodes.size
  · rw [last, Nat.add_mod_right, Nat.mod_eq_of_lt hi]
    exact fine
  · exact h (d + 1) (by omega) (by omega)

theorem looked_all (nodes : Array String) (was next : Std.HashMap String String) (out : Std.HashSet String) (i : Nat)
    (all : holdsAll nodes was next) (hi : i < nodes.size ∨ nodes.size = 0) (h : looked nodes was next out i 0) (x : String)
    (there : settled was next out x ≠ none) : isFine was next out x := by
  obtain ⟨k, hk, e⟩ := Array.getElem_of_mem (settled_node nodes was next out all x there)
  have := h ((k + nodes.size - i) % nodes.size) (by omega) (Nat.mod_lt _ (by omega))
  rw [Nat.add_mod_mod, show i + (k + nodes.size - i) = k + nodes.size by omega, Nat.add_mod_right, Nat.mod_eq_of_lt hk,
    getElem!_pos nodes k hk, e] at this
  exact this

theorem noRing_end (was next : Std.HashMap String String) (out : Std.HashSet String)
    (fine : ∀ x, settled was next out x ≠ none → isFine was next out x) (board : noLoop was) : noRing was next out := by
  rintro x ⟨n, round⟩
  apply board x
  apply onRing_same (settled was next out) _ x n round
  intro k y hk hy
  have goes : settled was next out y ≠ none := by
    intro no
    have : wayUp (settled was next out) x (k + 1) = none := by simp [wayUp, hy, no]
    rw [wayUp_none _ x (k + 1) (n + 1) this (by omega)] at round
    cases round
  cases left : out.contains y with
  | true => simp [settled, left]
  | false => exact absurd (onRing_past _ x y n k round hy) ((fine y goes).2 left)

theorem whole_end (was next : Std.HashMap String String) (out : Std.HashSet String)
    (fine : ∀ x, settled was next out x ≠ none → isFine was next out x) (board : whole was) :
    wholeWithout was next out := by
  intro x p hp ne
  rcases (fine x (by simp [hp])).1 p hp ne with there | ⟨left, gone⟩
  · exact there
  · exact absurd gone (board x p (by simpa only [settled, left, ite_true] using hp) ne)

theorem toSettle_more (nodes : Array String) (out : Std.HashSet String) (toLook : Nat) (x : String) (node : x ∈ nodes)
    (new : out.contains x = false) : toSettle nodes (out.insert x) nodes.size < toSettle nodes out toLook := by
  have := notIn_insert nodes out x node new
  unfold toSettle
  have : (notIn nodes (out.insert x) + 1) * (nodes.size + 1) ≤ notIn nodes out * (nodes.size + 1) :=
    Nat.mul_le_mul_right _ this
  rw [Nat.add_mul] at this
  omega

/-! One lemma for each way a node looked at can go. -/

/-- `y` is to be left out too: it is not yet, and as it is something is wrong. -/
def reason (nodes : Array String) (was next : Std.HashMap String String) (out : Std.HashSet String) (y : String) : Prop :=
  y ∈ nodes ∧ out.contains y = false ∧ ¬ (noRing was next out ∧ wholeWithout was next out)

theorem has_iff (m : Std.HashMap String String) (x : String) : m.contains x = true ↔ m.get? x ≠ none := by
  simp

theorem there_iff (was next : Std.HashMap String String) (out : Std.HashSet String) (p : String) :
    (if out.contains p = true then was.contains p else next.contains p) = true ↔ settled was next out p ≠ none := by
  unfold settled
  split <;> exact has_iff _ _

/-- What a node that stays as it is hangs from stays too. -/
theorem reason_up (nodes : Array String) (was next : Std.HashMap String String) (out : Std.HashSet String) (x p : String)
    (all : holdsAll nodes was next) (up : settled was next out x = some p)
    (gone : (!(decide (p = "") || if out.contains p = true then was.contains p else next.contains p)) = true)
    (there : was.contains p = true) : reason nodes was next out p := by
  simp only [Bool.not_eq_true', Bool.or_eq_false_iff, decide_eq_false_iff_not] at gone
  have none : settled was next out p = none := by
    by_contra no
    rw [(there_iff was next out p).2 no] at gone
    simp at gone
  refine ⟨all p (.inl ((has_iff was p).1 there)), ?_, fun ok => ok.2 x p up gone.1 none⟩
  by_contra left
  have left : out.contains p = true := by simpa using left
  simp only [settled, left, ite_true] at none
  exact (has_iff was p).1 there none

/-- A changed node that hangs from one that is not there. -/
theorem reason_gone (nodes : Array String) (was next : Std.HashMap String String) (out : Std.HashSet String)
    (x p : String) (node : x ∈ nodes) (new : ¬ out.contains x = true) (up : settled was next out x = some p)
    (gone : (!(decide (p = "") || if out.contains p = true then was.contains p else next.contains p)) = true) :
    reason nodes was next out x := by
  simp only [Bool.not_eq_true', Bool.or_eq_false_iff, decide_eq_false_iff_not] at gone
  refine ⟨node, by simpa using new, fun ok => ok.2 x p up gone.1 ?_⟩
  by_contra no
  rw [(there_iff was next out p).2 no] at gone
  simp at gone

theorem walk_answer (nodes : Array String) (was next : Std.HashMap String String) (out : Std.HashSet String)
    (x «at» : String) (pastTop leaves : Bool) (steps : Nat) (all : holdsAll nodes was next)
    (h : wentUp was next out x «at» pastTop leaves steps)
    (stop : ¬ (!pastTop && !leaves && decide (steps < nodes.size)) = true) :
    leaves = true ↔ onRing (settled was next out) x := by
  apply walkedUp_end _ nodes (settled_node nodes was next out all) x «at» pastTop leaves steps h
  cases pastTop <;> cases leaves <;> simp_all

/-- One that comes back to itself. -/
theorem reason_ring (nodes : Array String) (was next : Std.HashMap String String) (out : Std.HashSet String) (x : String)
    (node : x ∈ nodes) (new : (!out.contains x) = true) (ring : onRing (settled was next out) x) :
    reason nodes was next out x := ⟨node, by simpa using new, fun ok => ok.1 x ring⟩

theorem fine_top (was next : Std.HashMap String String) (out : Std.HashSet String) (x : String)
    (none : ¬ (settled was next out x).isSome = true) : isFine was next out x := by
  have none : settled was next out x = Option.none := by simpa using none
  refine ⟨by simp [none], fun _ ⟨n, round⟩ => ?_⟩
  rw [wayUp_none _ x 1 (n + 1) (by simp [wayUp, none]) (by omega)] at round
  cases round

/-- It stays as it is under one the board does not have either. -/
theorem fine_was (was next : Std.HashMap String String) (out : Std.HashSet String) (x p : String)
    (left : out.contains x = true) (up : settled was next out x = some p) (gone : ¬ was.contains p = true) :
    isFine was next out x := by
  refine ⟨fun q hq _ => .inr ⟨left, ?_⟩, by simp [left]⟩
  obtain rfl : p = q := by simpa [up] using hq
  simpa using gone

theorem fine_there (was next : Std.HashMap String String) (out : Std.HashSet String) (x p : String)
    (up : settled was next out x = some p)
    (there : ¬ (!(decide (p = "") || if out.contains p = true then was.contains p else next.contains p)) = true)
    (ring : out.contains x = false → ¬ onRing (settled was next out) x) : isFine was next out x := by
  refine ⟨fun q hq ne => .inl ?_, ring⟩
  obtain rfl : p = q := by simpa [up] using hq
  apply (there_iff was next out p).1
  simpa only [ne, decide_false, Bool.false_or, Bool.not_eq_true', Bool.not_eq_false] using there

theorem wentUp_step (was next : Std.HashMap String String) (out : Std.HashSet String) (x «at» p : String) (steps : Nat)
    (h : wentUp was next out x «at» false false steps) (up : settled was next out «at» = some p) :
    wentUp was next out x p false (decide (p = x)) (steps + 1) := walkedUp_step _ x «at» p steps h up

theorem wentUp_top (was next : Std.HashMap String String) (out : Std.HashSet String) (x «at» : String) (steps : Nat)
    (h : wentUp was next out x «at» false false steps) (up : settled was next out «at» = none) :
    wentUp was next out x «at» true false (steps + 1) := walkedUp_top _ x «at» steps h up

theorem toSettle_less (nodes : Array String) (out : Std.HashSet String) (toLook : Nat) (pos : 0 < toLook) :
    toSettle nodes out (toLook - 1) < toSettle nodes out toLook := by
  unfold toSettle
  omega
