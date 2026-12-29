import «ways»

/-- The nodes are all there, and none has the empty id, which stands for no parent. -/
def holdsEvery (nodes : Array String) (now back : Std.HashMap String String) : Prop :=
  (∀ x, now.get? x ≠ none ∨ back.get? x ≠ none → x ∈ nodes) ∧ back.contains "" = false

/-- The undo does not both delete a node and put it back. -/
def apart (deletes : Std.HashSet String) (back : Std.HashMap String String) : Prop :=
  ∀ x, deletes.contains x = true → back.contains x = false

/-- What each node hangs from after the undo: one put back and not `out` as it was, any other as it is now. -/
def undone (now back : Std.HashMap String String) (out : Std.HashSet String) (x : String) : Option String :=
  if back.contains x && !out.contains x then back.get? x else now.get? x

/-- Going up from a node never leads back to it. -/
def loopless (m : Std.HashMap String String) : Prop := ∀ x, ¬ onRing (fun y => m.get? y) x

/-- Nor does it after the undo. -/
def ringless (now back : Std.HashMap String String) (out : Std.HashSet String) : Prop :=
  ∀ x, ¬ onRing (undone now back out) x

/-- The undo deletes it, and it is not left. -/
def goes (deletes out : Std.HashSet String) (x : String) : Prop := deletes.contains x = true ∧ out.contains x = false

/-- What a node that stays hangs from, when it is on the board, does not go. -/
def noneHangs (now back : Std.HashMap String String) (deletes out : Std.HashSet String) : Prop :=
  ∀ x p, ¬ goes deletes out x → undone now back out x = some p → now.contains p = true → ¬ goes deletes out p

/-- What a node hangs from is on the board (the centre hangs from ""). -/
def rooted (now : Std.HashMap String String) : Prop :=
  ∀ x p, now.get? x = some p → p ≠ "" → now.contains p = true

/-- One put back that is not on the board now is not left out. -/
def goneComeBack (now back : Std.HashMap String String) (out : Std.HashSet String) : Prop :=
  ∀ x, back.contains x = true → now.contains x = false → out.contains x = false

def noneKept : Std.HashSet String := ∅

def allComeBack (back : Std.HashMap String String) (out : Std.HashSet String) : Prop :=
  ∀ x, back.contains x = true → out.contains x = false

/-- What is left is one it puts back, or one it deletes with one under it that stays. -/
def onlyForOthers (now back : Std.HashMap String String) (deletes out : Std.HashSet String) : Prop :=
  ∀ p, out.contains p = true → back.contains p = true ∨
    deletes.contains p = true ∧ ∃ x, undone now back out x = some p ∧ ¬ goes deletes out x

/-! What the loops of `mindUndoKept` have done so far, for the proof. -/

/-- Only nodes put back are left, and those only for a reason. -/
def ringsCut (now back : Std.HashMap String String) (out : Std.HashSet String) : Prop :=
  (∀ x, out.contains x = true → back.contains x = true) ∧
  (rooted now → loopless back → goneComeBack now back out) ∧
  (ringless now back noneKept → allComeBack back out)

def seenRings (nodes : Array String) (now back : Std.HashMap String String) (out : Std.HashSet String)
    (i toLook : Nat) : Prop :=
  roundOf nodes (fun x => (back.contains x && !out.contains x) = true → ¬ onRing (undone now back out) x) i toLook

def ringsDone (now back : Std.HashMap String String) (out : Std.HashSet String) : Prop :=
  (loopless now → ringless now back out) ∧
  (rooted now → loopless back → goneComeBack now back out) ∧
  (ringless now back noneKept → allComeBack back out)

def seenHanging (nodes : Array String) (now back : Std.HashMap String String) (deletes out : Std.HashSet String)
    (j toPass : Nat) : Prop :=
  roundOf nodes (fun x => ∀ p, ¬ goes deletes out x → undone now back out x = some p → now.contains p = true →
    ¬ goes deletes out p) j toPass

def toSettleUndo (nodes : Array String) (out : Std.HashSet String) (toLook : Nat) : Nat := toSettleIn nodes out toLook

/-- The way up from `x` so far (`walkedUp`). -/
def climbed (now back : Std.HashMap String String) (out : Std.HashSet String) (x «at» : String) (pastTop looped : Bool)
    (steps : Nat) : Prop := walkedUp (undone now back out) x «at» pastTop looped steps

/-- `stays` is one put back, on the board now if any of those come past is. -/
def bestOf (now back : Std.HashMap String String) (out : Std.HashSet String) (x stays : String) (steps : Nat) : Prop :=
  (back.contains stays && !out.contains stays) = true ∧
  (now.contains stays = true ∨ ∀ k y, k < steps → wayUp (undone now back out) x k = some y →
    (back.contains y && !out.contains y) = true → now.contains y = false)

theorem undone_node (nodes : Array String) (now back : Std.HashMap String String) (out : Std.HashSet String)
    (all : holdsEvery nodes now back) (x : String) (h : undone now back out x ≠ none) : x ∈ nodes := by
  unfold undone at h
  split at h
  · exact all.1 x (.inr h)
  · exact all.1 x (.inl h)

theorem back_node (nodes : Array String) (now back : Std.HashMap String String) (all : holdsEvery nodes now back)
    (x : String) (h : back.contains x = true) : x ∈ nodes := all.1 x (.inr (by simpa using h))

theorem ringsCut_start (now back : Std.HashMap String String) : ringsCut now back ∅ :=
  ⟨by simp, fun _ _ x _ _ => by simp, fun _ x _ => by simp⟩

/-- A ring that comes past none put back that is on the board now is one of what is put back. -/
theorem ring_back (nodes : Array String) (now back : Std.HashMap String String) (out : Std.HashSet String) (x : String)
    (m : Nat) (all : holdsEvery nodes now back) (root : rooted now)
    (new : (back.contains x && !out.contains x) = true) (round : wayUp (undone now back out) x (m + 1) = some x)
    (gone : ∀ k y, k < m + 1 → wayUp (undone now back out) x k = some y →
      (back.contains y && !out.contains y) = true → now.contains y = false) :
    onRing (fun y => back.get? y) x := by
  apply onRing_same (undone now back out) _ x m round
  intro k y hk hy
  suffices new' : (back.contains y && !out.contains y) = true by simp [undone, new']
  by_contra no
  -- from one that hangs as it does now on, all do
  have : ∀ d z, k + d ≤ m + 1 → wayUp (undone now back out) x (k + d) = some z →
      ¬ (back.contains z && !out.contains z) = true := by
    intro d
    induction d with
    | zero =>
      intro z _ hz
      rw [Nat.add_zero, hy] at hz
      obtain rfl := Option.some.inj hz
      exact no
    | succ d ih =>
      intro z hd hz new'
      rw [← Nat.add_assoc, wayUp] at hz
      cases hw : wayUp (undone now back out) x (k + d) with
      | none => rw [hw] at hz; cases hz
      | some w =>
        have old := ih w (by omega) hw
        rw [hw, Option.bind_some, undone, ite_eq_right old] at hz
        have ne : z ≠ "" := by
          rintro rfl
          rw [all.2] at new'
          simp at new'
        have there := root w z hz ne
        by_cases last : k + (d + 1) = m + 1
        · have : z = x := by
            have full : wayUp (undone now back out) x (k + (d + 1)) = some z := by
              rw [← Nat.add_assoc, wayUp, hw, Option.bind_some, undone, ite_eq_right old, hz]
            rw [last, round] at full
            exact (Option.some.inj full).symm
          subst this
          rw [gone 0 z (by omega) rfl new] at there
          cases there
        · have full : wayUp (undone now back out) x (k + (d + 1)) = some z := by
            rw [← Nat.add_assoc, wayUp, hw, Option.bind_some, undone, ite_eq_right old, hz]
          rw [gone _ z (by omega) full new'] at there
          cases there
  exact this (m + 1 - k) x (by omega) (by rw [Nat.add_sub_cancel' (by omega), round]) new

/-- The best of a ring is left as it is now. -/
theorem ringsCut_more (nodes : Array String) (now back : Std.HashMap String String) (out : Std.HashSet String)
    (x «at» stays : String) (pastTop : Bool) (steps : Nat) (all : holdsEvery nodes now back)
    (h : ringsCut now back out) (new : (back.contains x && !out.contains x) = true)
    (walk : climbed now back out x «at» pastTop true steps) (best : bestOf now back out x stays steps) :
    ringsCut now back (out.insert stays) := by
  obtain ⟨pos, top, here⟩ := walk.2.1 rfl
  have round : wayUp (undone now back out) x (steps - 1 + 1) = some x := by
    rw [Nat.sub_add_cancel pos, walk.1, top, here]
    simp
  obtain ⟨b, c⟩ := best
  refine ⟨fun y hy => ?_, fun root clean y hb hn => ?_, fun ok => ?_⟩
  · simp only [Std.HashSet.contains_insert, Bool.or_eq_true, beq_iff_eq] at hy
    rcases hy with rfl | hy
    · simp only [Bool.and_eq_true] at b
      exact b.1
    · exact h.1 y hy
  · have before := h.2.1 root clean y hb hn
    rcases c with there | gone
    · have : stays ≠ y := by
        rintro rfl
        rw [there] at hn
        cases hn
      simp [Std.HashSet.contains_insert, this, before]
    · exact absurd (ring_back nodes now back out x (steps - 1) all root new round
        fun k z hk => gone k z (by omega)) (clean x)
  · have whole := h.2.2 ok
    have same : undone now back out = undone now back noneKept := by
      funext y
      unfold undone noneKept
      cases hb : back.contains y with
      | false => simp
      | true => simp [whole y hb]
    rw [same] at round
    exact absurd ⟨steps - 1, round⟩ (ok x)

theorem ringsCut_done (nodes : Array String) (now back : Std.HashMap String String) (out : Std.HashSet String) (i : Nat)
    (all : holdsEvery nodes now back) (hi : i < nodes.size ∨ nodes.size = 0) (h : ringsCut now back out)
    (seen : seenRings nodes now back out i 0) : ringsDone now back out := by
  refine ⟨fun board x ⟨n, round⟩ => ?_, h.2⟩
  apply board x
  apply onRing_same (undone now back out) _ x n round
  intro k y hk hy
  by_cases new : (back.contains y && !out.contains y) = true
  · have : y ∈ nodes := back_node nodes now back all y (by simp only [Bool.and_eq_true] at new; exact new.1)
    exact absurd (onRing_past _ x y n k round hy) (roundOf_all nodes _ i hi seen y this new)
  · rw [undone, ite_eq_right new]

theorem onlyForOthers_start (now back : Std.HashMap String String) (deletes out : Std.HashSet String)
    (h : ringsCut now back out) : onlyForOthers now back deletes out := fun p hp => .inl (h.1 p hp)

/-- Leaving one that is not put back changes nothing about where the nodes hang. -/
theorem undone_insert (now back : Std.HashMap String String) (out : Std.HashSet String) (p : String)
    (h : back.contains p = false) : undone now back (out.insert p) = undone now back out := by
  funext y
  unfold undone
  by_cases e : p = y
  · subst e
    simp [h]
  · simp [Std.HashSet.contains_insert, e]

theorem ringsDone_more (now back : Std.HashMap String String) (out : Std.HashSet String) (p : String)
    (h : ringsDone now back out) (no : back.contains p = false) : ringsDone now back (out.insert p) := by
  have ne : ∀ y, back.contains y = true → (out.insert p).contains y = out.contains y := by
    intro y hy
    have : p ≠ y := by
      rintro rfl
      rw [no] at hy
      cases hy
    simp [Std.HashSet.contains_insert, this]
  refine ⟨fun board x => ?_, fun root clean y hb hn => ?_, fun ok y hb => ?_⟩
  · rw [undone_insert _ _ _ _ no]
    exact h.1 board x
  · rw [ne y hb]
    exact h.2.1 root clean y hb hn
  · rw [ne y hb]
    exact h.2.2 ok y hb

theorem onlyForOthers_more (now back : Std.HashMap String String) (deletes out : Std.HashSet String) (y p : String)
    (h : onlyForOthers now back deletes out) (no : back.contains p = false) (del : deletes.contains p = true)
    (up : undone now back out y = some p) (stay : ¬ goes deletes out y) :
    onlyForOthers now back deletes (out.insert p) := by
  have more : ∀ z, ¬ goes deletes out z → ¬ goes deletes (out.insert p) z := by
    rintro z hz ⟨d, o⟩
    simp only [Std.HashSet.contains_insert, Bool.or_eq_false_iff] at o
    exact hz ⟨d, o.2⟩
  intro q hq
  rw [undone_insert _ _ _ _ no]
  simp only [Std.HashSet.contains_insert, Bool.or_eq_true, beq_iff_eq] at hq
  rcases hq with rfl | hq
  · exact .inr ⟨del, y, up, more y stay⟩
  · rcases h q hq with b | ⟨d, z, hz, sz⟩
    · exact .inl b
    · exact .inr ⟨d, z, hz, more z sz⟩

theorem noneHangs_end (nodes : Array String) (now back : Std.HashMap String String) (deletes out : Std.HashSet String)
    (j : Nat) (all : holdsEvery nodes now back) (hj : j < nodes.size ∨ nodes.size = 0)
    (seen : seenHanging nodes now back deletes out j 0) : noneHangs now back deletes out := fun x p stay up =>
  roundOf_all nodes _ j hj seen x (undone_node nodes now back out all x (by simp [up])) p stay up

theorem climbed_answer (nodes : Array String) (now back : Std.HashMap String String) (out : Std.HashSet String)
    (x «at» : String) (pastTop looped : Bool) (steps : Nat) (all : holdsEvery nodes now back)
    (h : climbed now back out x «at» pastTop looped steps)
    (stop : ¬ (!pastTop && !looped && decide (steps < nodes.size)) = true) :
    looped = true ↔ onRing (undone now back out) x := by
  apply walkedUp_end _ nodes (undone_node nodes now back out all) x «at» pastTop looped steps h
  cases pastTop <;> cases looped <;> simp_all

theorem bestOf_start (now back : Std.HashMap String String) (out : Std.HashSet String) (x : String)
    (new : (back.contains x && !out.contains x) = true) : bestOf now back out x x 0 :=
  ⟨new, .inr fun _ _ h => absurd h (by omega)⟩

/-- One that is on the board now is found. -/
theorem bestOf_take (now back : Std.HashMap String String) (out : Std.HashSet String) (x «at» stays : String)
    (steps : Nat) (h : (!now.contains stays && now.contains «at» && back.contains «at» && !out.contains «at») = true) :
    bestOf now back out x «at» (steps + 1) := by
  simp only [Bool.and_eq_true] at h
  exact ⟨by simp [h.1.2, h.2], .inl h.1.1.2⟩

theorem bestOf_pass (now back : Std.HashMap String String) (out : Std.HashSet String) (x «at» stays : String)
    (looped : Bool) (steps : Nat) (walk : climbed now back out x «at» false looped steps)
    (best : bestOf now back out x stays steps)
    (h : ¬ (!now.contains stays && now.contains «at» && back.contains «at» && !out.contains «at») = true) :
    bestOf now back out x stays (steps + 1) := by
  refine ⟨best.1, ?_⟩
  rcases best.2 with there | gone
  · exact .inl there
  · cases hs : now.contains stays with
    | true => exact .inl rfl
    | false =>
      refine .inr fun k y hk hy new => ?_
      rcases Nat.lt_succ_iff_lt_or_eq.1 hk with l | rfl
      · exact gone k y l hy new
      · have here := walk.1
        simp only [Bool.false_eq_true, ite_false] at here
        obtain rfl := Option.some.inj (here.symm.trans hy)
        simp only [Bool.and_eq_true, Bool.not_eq_true'] at new
        cases hn : now.contains «at» with
        | false => rfl
        | true => exact absurd (by simp [hs, hn, new.1, new.2]) h

/-- A node looked at that hangs from one that goes: that one is left too. -/
theorem hangs_why (nodes : Array String) (now back : Std.HashMap String String) (deletes out : Std.HashSet String)
    (y p : String) (all : holdsEvery nodes now back) (two : apart deletes back)
    (h : (!(deletes.contains y && !out.contains y) && now.contains p && deletes.contains p && !out.contains p) = true) :
    p ∈ nodes ∧ out.contains p = false ∧ back.contains p = false ∧ deletes.contains p = true ∧ ¬ goes deletes out y := by
  simp only [Bool.and_eq_true, Bool.not_eq_true'] at h
  obtain ⟨⟨⟨stay, there⟩, del⟩, new⟩ := h
  refine ⟨all.1 p (.inl (by simpa using there)), new, two p del, del, fun ⟨d, o⟩ => ?_⟩
  simp [d, o] at stay

theorem hangs_fine (now back : Std.HashMap String String) (deletes out : Std.HashSet String) (y p : String)
    (up : undone now back out y = some p)
    (h : ¬ (!(deletes.contains y && !out.contains y) && now.contains p && deletes.contains p && !out.contains p) = true) :
    ∀ q, ¬ goes deletes out y → undone now back out y = some q → now.contains q = true → ¬ goes deletes out q := by
  rintro q stay hq there ⟨d, o⟩
  obtain rfl : p = q := by simpa [up] using hq
  apply h
  simp only [there, d, o, Bool.and_true, Bool.not_false]
  cases hd : deletes.contains y <;> cases ho : out.contains y <;> simp
  exact stay ⟨hd, ho⟩
