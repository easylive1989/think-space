import «folder-loop.types»

/-- The folder that folder `x` is in; none at the top, or when `x` is not there. -/
def parentOf (parents : Std.HashMap String String) (x : String) : Option String :=
  parents[x]?

/-- Where `n` steps up from `x` lead: `x` itself for 0, then its parent, and so on; none past the top. -/
def climb (parents : Std.HashMap String String) (x : String) : Nat → Option String
  | 0 => some x
  | n + 1 => (climb parents x n).bind (parentOf parents)

/-- `y` is `x` itself, or a folder somewhere above it. -/
def isAbove (parents : Std.HashMap String String) (x y : String) : Prop :=
  ∃ n, climb parents x n = some y

/-- No folder is inside itself: going up from one never leads back to it. -/
def noLoop (parents : Std.HashMap String String) : Prop :=
  ∀ x n, climb parents x (n + 1) ≠ some x

/-- The folders after `id` is put under `p`. -/
def moved (parents : Std.HashMap String String) (id p : String) : Std.HashMap String String :=
  parents.insert id p

/-! What the loop of `wouldLoop` has done so far, for the proof. -/

/-- `steps` steps up from `x` lead to `at`, or, once `pastTop`, nowhere. -/
def climbed (pastTop : Bool) («at» : String) (parents : Std.HashMap String String) (x : String) (steps : Nat) : Prop :=
  climb parents x steps = if pastTop then none else some «at»

/-- Fewer than `steps` steps up from `x` never lead to `y`. -/
def notBefore (parents : Std.HashMap String String) (x y : String) (steps : Nat) : Prop :=
  ∀ k, k < steps → climb parents x k ≠ some y

theorem climb_add (parents : Std.HashMap String String) (x : String) (m n : Nat) :
    climb parents x (m + n) = (climb parents x m).bind fun y => climb parents y n := by
  induction n with
  | zero => cases climb parents x m <;> simp [climb]
  | succ n ih =>
    rw [← Nat.add_assoc, climb, ih]
    cases climb parents x m <;> simp [climb]

theorem climb_none (parents : Std.HashMap String String) (x : String) (m n : Nat) (h : climb parents x m = none)
    (le : m ≤ n) : climb parents x n = none := by
  obtain ⟨d, rfl⟩ := Nat.exists_eq_add_of_le le
  simp [climb_add, h]

/-- A way up that leads to `y` leads there within as many steps as there are folders. -/
theorem climb_short (parents : Std.HashMap String String) (x y : String) (h : isAbove parents x y) :
    ∃ n, n ≤ parents.size ∧ climb parents x n = some y := by
  classical
  let m := Nat.find h
  have hm : climb parents x m = some y := Nat.find_spec h
  have least : ∀ k, k < m → climb parents x k ≠ some y := fun k hk => Nat.find_min h hk
  refine ⟨m, ?_, hm⟩
  -- every stop before the last is a folder that is there
  have there : ∀ k, k < m → ∃ z, climb parents x k = some z ∧ z ∈ parents := by
    intro k hk
    cases hz : climb parents x k with
    | none => rw [climb_none parents x k m hz (by omega)] at hm; cases hm
    | some z =>
      refine ⟨z, rfl, ?_⟩
      by_contra no
      have : climb parents x (k + 1) = none := by
        simp [climb, hz, parentOf, Std.HashMap.getElem?_eq_none no]
      rw [climb_none parents x (k + 1) m this (by omega)] at hm
      cases hm
  -- and no two of them are the same: the way between them could be left out
  have apart : ∀ i j, i < j → j < m → climb parents x i ≠ climb parents x j := by
    intro i j hij hj e
    apply least (i + (m - j)) (by omega)
    rw [climb_add, e, ← climb_add, Nat.add_sub_cancel' (by omega)]
    exact hm
  have card : (Finset.range m).card ≤ parents.keys.toFinset.card := by
    apply Finset.card_le_card_of_injOn (fun k => (climb parents x k).getD "")
    · intro k hk
      obtain ⟨z, hz, hin⟩ := there k (by simpa using hk)
      simpa [hz] using hin
    · intro i hi j hj e
      obtain ⟨a, ha, _⟩ := there i (by simpa using hi)
      obtain ⟨b, hb, _⟩ := there j (by simpa using hj)
      have ab : a = b := by simpa [ha, hb] using e
      rcases Nat.lt_trichotomy i j with l | l | l
      · exact absurd (by rw [ha, hb, ab]) (apart i j l (by simpa using hj))
      · exact l
      · exact absurd (by rw [ha, hb, ab]) (apart j i l (by simpa using hi))
  have := List.toFinset_card_le parents.keys
  simp only [Finset.card_range, Std.HashMap.length_keys] at *
  omega

theorem parentOf_moved_self (parents : Std.HashMap String String) (id p : String) :
    parentOf (moved parents id p) id = some p := by
  simp [parentOf, moved]

theorem parentOf_moved_other (parents : Std.HashMap String String) (id p x : String) (h : x ≠ id) :
    parentOf (moved parents id p) x = parentOf parents x := by
  simp [parentOf, moved, Std.HashMap.getElem?_insert, Ne.symm h]

/-- The way up from `x` is as before the move as far as it has not come past `id`. -/
theorem climb_moved (parents : Std.HashMap String String) (id p x : String) (n : Nat)
    (h : ∀ k, k < n → climb parents x k ≠ some id) : climb (moved parents id p) x n = climb parents x n := by
  induction n with
  | zero => rfl
  | succ n ih =>
    rw [climb, climb, ih fun k hk => h k (by omega)]
    cases hz : climb parents x n with
    | none => rfl
    | some z => exact parentOf_moved_other parents id p z fun e => h n (by omega) (by rw [hz, e])

/-- Put under itself or below itself, a folder is in a loop. -/
theorem moved_loops (parents : Std.HashMap String String) (id p : String) (h : isAbove parents p id) :
    ¬ noLoop (moved parents id p) := by
  classical
  intro none
  apply none id (Nat.find h)
  have up := climb_moved parents id p p (Nat.find h) fun k hk => Nat.find_min h hk
  rw [Nat.add_comm, climb_add]
  simp only [climb, Option.bind_some, parentOf_moved_self]
  rw [up]
  exact Nat.find_spec h

/-- Put anywhere else, it makes no loop where there was none. -/
theorem moved_no_loop (parents : Std.HashMap String String) (id p : String) (h : ¬ isAbove parents p id)
    (before : noLoop parents) : noLoop (moved parents id p) := by
  intro x n back
  by_cases past : ∃ k, k < n + 1 ∧ climb parents x k = some id
  · classical
    -- the loop goes through `id`, so it goes on from `p` and back to `id`: `id` was above `p`
    obtain ⟨lt, at_id⟩ := Nat.find_spec past
    have first : climb (moved parents id p) x (Nat.find past) = some id := by
      rw [climb_moved parents id p x _ fun k hk e => Nat.find_min past hk ⟨by omega, e⟩]
      exact at_id
    generalize Nat.find past = k at lt first
    have round : climb (moved parents id p) x ((n + 1) + k) = some id := by
      rw [climb_add, back]
      exact first
    rw [show (n + 1) + k = k + (1 + n) by omega, climb_add, first] at round
    simp only [Option.bind_some] at round
    rw [climb_add] at round
    simp only [climb, Option.bind_some, parentOf_moved_self] at round
    rw [climb_moved parents id p p n fun j _ e => h ⟨j, e⟩] at round
    exact h ⟨n, round⟩
  · rw [climb_moved parents id p x (n + 1) fun k hk e => past ⟨k, hk, e⟩] at back
    exact before x n back
