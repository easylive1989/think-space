import «block-pick.types»

/-! The lists are read from the front: `pos` is how many old blocks were read before `a`. -/

/-- The runs come one after another, within both lists. -/
def fitsFrom (a b : List String) (pos : Nat) : List BlockRun → Prop
  | [] => True
  | r :: rs => pos ≤ r.at ∧ r.at - pos + r.removed ≤ a.length ∧ r.at - pos + r.added ≤ b.length ∧
      fitsFrom (a.drop (r.at - pos + r.removed)) (b.drop (r.at - pos + r.added)) (r.at + r.removed) rs

/-- They do, and the blocks before each run, and after the last, are the same in both. -/
def isDiffFrom (a b : List String) (pos : Nat) : List BlockRun → Prop
  | [] => a = b
  | r :: rs => pos ≤ r.at ∧ r.at - pos + r.removed ≤ a.length ∧ r.at - pos + r.added ≤ b.length ∧
      a.take (r.at - pos) = b.take (r.at - pos) ∧
      isDiffFrom (a.drop (r.at - pos + r.removed)) (b.drop (r.at - pos + r.added)) (r.at + r.removed) rs

/-- The old blocks up to the run (number `k`), then its new blocks if it is picked, else its old ones, and so on. -/
def weave (picked : Std.HashSet Int) (a b : List String) (pos k : Nat) : List BlockRun → List String
  | [] => a
  | r :: rs => a.take (r.at - pos) ++
      (if picked.contains (k : Int) then (b.drop (r.at - pos)).take r.added else (a.drop (r.at - pos)).take r.removed) ++
      weave picked (a.drop (r.at - pos + r.removed)) (b.drop (r.at - pos + r.added)) (r.at + r.removed) (k + 1) rs

def fits (a b : Array String) (runs : Array BlockRun) : Prop := fitsFrom a.toList b.toList 0 runs.toList

def isDiff (a b : Array String) (runs : Array BlockRun) : Prop := isDiffFrom a.toList b.toList 0 runs.toList

def woven (a b : Array String) (runs : Array BlockRun) (picked : Std.HashSet Int) : Array String :=
  (weave picked a.toList b.toList 0 0 runs.toList).toArray

def nonePicked (runs : Array BlockRun) (picked : Std.HashSet Int) : Prop :=
  ∀ k : Nat, k < runs.size → picked.contains (k : Int) = false

def allPicked (runs : Array BlockRun) (picked : Std.HashSet Int) : Prop :=
  ∀ k : Nat, k < runs.size → picked.contains (k : Int) = true

/-! What the loops have done so far, for the proof. -/

/-- With the runs of what is left after `at` and `from`, `runs` are those of the whole. -/
def diffTo (a b : Array String) (runs : Array BlockRun) («at» «from» : Nat) : Prop :=
  ∀ rest, isDiffFrom (a.toList.drop «at») (b.toList.drop «from») «at» rest →
    isDiffFrom a.toList b.toList 0 (runs.toList ++ rest)

/-- What is left, woven, goes after `out`. -/
def wovenTo (a b : Array String) (runs : Array BlockRun) (picked : Std.HashSet Int) (k i j : Nat)
    (out : Array String) : Prop :=
  i ≤ a.size ∧ (k < runs.size → j ≤ b.size) ∧ fitsFrom (a.toList.drop i) (b.toList.drop j) i (runs.toList.drop k) ∧
  out.toList ++ weave picked (a.toList.drop i) (b.toList.drop j) i k (runs.toList.drop k) =
    weave picked a.toList b.toList 0 0 runs.toList

/-- The same inside run `k`, `gone` of its old blocks and `come` of its new ones read. -/
def wovenIn (a b : Array String) (runs : Array BlockRun) (picked : Std.HashSet Int) (k i j gone come : Nat)
    (out : Array String) : Prop :=
  gone ≤ runs[k]!.removed ∧ come ≤ runs[k]!.added ∧
  i + (runs[k]!.removed - gone) = runs[k]!.at + runs[k]!.removed ∧
  i + (runs[k]!.removed - gone) ≤ a.size ∧ j + (runs[k]!.added - come) ≤ b.size ∧
  fitsFrom (a.toList.drop (i + (runs[k]!.removed - gone))) (b.toList.drop (j + (runs[k]!.added - come)))
    (runs[k]!.at + runs[k]!.removed) (runs.toList.drop (k + 1)) ∧
  out.toList ++ (if picked.contains (k : Int) then (b.toList.drop j).take (runs[k]!.added - come)
      else (a.toList.drop i).take (runs[k]!.removed - gone)) ++
    weave picked (a.toList.drop (i + (runs[k]!.removed - gone))) (b.toList.drop (j + (runs[k]!.added - come)))
      (runs[k]!.at + runs[k]!.removed) (k + 1) (runs.toList.drop (k + 1)) =
    weave picked a.toList b.toList 0 0 runs.toList

theorem weave_none (picked : Std.HashSet Int) (rs : List BlockRun) : ∀ (a b : List String) (pos k : Nat),
    fitsFrom a b pos rs → (∀ l, l < rs.length → picked.contains ((k + l : Nat) : Int) = false) →
    weave picked a b pos k rs = a := by
  induction rs with
  | nil => intros; rfl
  | cons r rs ih =>
    intro a b pos k h none
    obtain ⟨_, _, _, rest⟩ := h
    have here := none 0 (by simp)
    rw [Nat.add_zero] at here
    rw [weave, here, ih _ _ _ _ rest fun l hl => by
      have := none (l + 1) (by simpa using hl)
      rwa [show k + (l + 1) = k + 1 + l by omega] at this]
    simp only [Bool.false_eq_true, ite_false]
    rw [← List.drop_drop, List.append_assoc, List.take_append_drop, List.take_append_drop]

theorem weave_all (picked : Std.HashSet Int) (rs : List BlockRun) : ∀ (a b : List String) (pos k : Nat),
    isDiffFrom a b pos rs → (∀ l, l < rs.length → picked.contains ((k + l : Nat) : Int) = true) →
    weave picked a b pos k rs = b := by
  induction rs with
  | nil => intro a b pos k h _; exact h
  | cons r rs ih =>
    intro a b pos k h all
    obtain ⟨_, _, _, same, rest⟩ := h
    have here := all 0 (by simp)
    rw [Nat.add_zero] at here
    rw [weave, here, same, ih _ _ _ _ rest fun l hl => by
      have := all (l + 1) (by simpa using hl)
      rwa [show k + (l + 1) = k + 1 + l by omega] at this]
    simp only [ite_true]
    rw [← List.drop_drop, List.append_assoc, List.take_append_drop, List.take_append_drop]

/-- One more block, the same in both, before a diff. -/
theorem isDiffFrom_same (x : String) (a b : List String) (pos : Nat) (rs : List BlockRun)
    (h : isDiffFrom a b (pos + 1) rs) : isDiffFrom (x :: a) (x :: b) pos rs := by
  cases rs with
  | nil => exact congrArg _ h
  | cons r rs =>
    obtain ⟨le, ha, hb, same, rest⟩ := h
    have e : r.at - pos = r.at - (pos + 1) + 1 := by omega
    refine ⟨by omega, by simp; omega, by simp; omega, ?_, ?_⟩
    · rw [e, List.take_succ_cons, List.take_succ_cons, same]
    · rw [e, show r.at - (pos + 1) + 1 + r.removed = r.at - (pos + 1) + r.removed + 1 by omega,
        show r.at - (pos + 1) + 1 + r.added = r.at - (pos + 1) + r.added + 1 by omega, List.drop_succ_cons,
        List.drop_succ_cons]
      exact rest

/-- A run at the very front of a diff. -/
theorem isDiffFrom_run (a b : List String) (pos gone come : Nat) (rs : List BlockRun) (ha : gone ≤ a.length)
    (hb : come ≤ b.length) (h : isDiffFrom (a.drop gone) (b.drop come) (pos + gone) rs) :
    isDiffFrom a b pos ({ «at» := pos, removed := gone, added := come } :: rs) := by
  refine ⟨Nat.le_refl _, by simpa using ha, by simpa using hb, by simp, by simpa using h⟩

theorem drop_at (l : Array String) (i : Nat) (h : i < l.size) : l.toList.drop i = l[i]! :: l.toList.drop (i + 1) := by
  rw [getElem!_pos l i h, List.drop_eq_getElem_cons (by simpa using h)]
  rfl

theorem diffTo_start (a b : Array String) : diffTo a b #[] 0 0 := fun _ h => by simpa using h

/-- A block kept, the run before it (if there is one) ended. -/
theorem diffTo_keep (a b : Array String) (runs : Array BlockRun) («at» «from» i j : Nat) (h : diffTo a b runs «at» «from»)
    (hi : «at» ≤ i) (hj : «from» ≤ j) (ha : i < a.size) (hb : j < b.size) (same : a[i]! = b[j]!) :
    diffTo a b (runs.push { «at» := «at», removed := i - «at», added := j - «from» }) (i + 1) (j + 1) := by
  intro rest d
  have d := isDiffFrom_same a[i]! _ _ i rest d
  rw [← drop_at a i ha, same, ← drop_at b j hb] at d
  rw [Array.toList_push, List.append_assoc]
  apply h
  apply isDiffFrom_run
  · simp; omega
  · simp; omega
  · rw [List.drop_drop, List.drop_drop, Nat.add_sub_cancel' hi, Nat.add_sub_cancel' hj]
    exact d

theorem diffTo_keep_only (a b : Array String) (runs : Array BlockRun) (i j : Nat) (h : diffTo a b runs i j)
    (ha : i < a.size) (hb : j < b.size) (same : a[i]! = b[j]!) : diffTo a b runs (i + 1) (j + 1) := by
  intro rest d
  have d := isDiffFrom_same a[i]! _ _ i rest d
  rw [← drop_at a i ha, same, ← drop_at b j hb] at d
  exact h rest d

theorem isDiff_last (a b : Array String) (runs : Array BlockRun) («at» «from» : Nat) (h : diffTo a b runs «at» «from»)
    (ha : «at» ≤ a.size) (hb : «from» ≤ b.size) :
    isDiff a b (runs.push { «at» := «at», removed := a.size - «at», added := b.size - «from» }) := by
  unfold isDiff
  rw [Array.toList_push]
  apply h
  apply isDiffFrom_run
  · simp
  · simp
  · show List.drop _ _ = List.drop _ _
    rw [List.drop_drop, List.drop_drop, Nat.add_sub_cancel' ha, Nat.add_sub_cancel' hb,
      List.drop_eq_nil_of_le (by simp), List.drop_eq_nil_of_le (by simp)]

theorem isDiff_done (a b : Array String) (runs : Array BlockRun) («at» «from» : Nat) (h : diffTo a b runs «at» «from»)
    (ha : a.size ≤ «at») (hb : b.size ≤ «from») : isDiff a b runs := by
  have := h [] (show List.drop _ _ = List.drop _ _ by
    rw [List.drop_eq_nil_of_le (by simpa using ha), List.drop_eq_nil_of_le (by simpa using hb)])
  simpa [isDiff] using this

theorem runs_at (runs : Array BlockRun) (k : Nat) (h : k < runs.size) :
    runs.toList.drop k = runs[k]! :: runs.toList.drop (k + 1) := by
  rw [getElem!_pos runs k h, List.drop_eq_getElem_cons (by simpa using h)]
  rfl

theorem wovenTo_start (a b : Array String) (runs : Array BlockRun) (picked : Std.HashSet Int) (h : fits a b runs) :
    wovenTo a b runs picked 0 0 0 #[] :=
  ⟨by omega, by omega, by simpa [fits] using h, by simp⟩

/-- A block before the next run. -/
theorem wovenTo_keep (a b : Array String) (runs : Array BlockRun) (picked : Std.HashSet Int) (k i j : Nat)
    (out : Array String) (h : wovenTo a b runs picked k i j out) (hi : i < a.size)
    (before : k < runs.size → i < runs[k]!.at) : wovenTo a b runs picked k (i + 1) (j + 1) (out.push a[i]!) := by
  obtain ⟨_, inB, f, w⟩ := h
  by_cases hk : k < runs.size
  · have lt := before hk
    rw [runs_at runs k hk] at f w
    obtain ⟨le, ha, hb, rest⟩ := f
    have e : runs[k]!.at - i = runs[k]!.at - (i + 1) + 1 := by omega
    simp only [List.length_drop, Array.length_toList] at ha hb
    unfold wovenTo
    rw [runs_at runs k hk]
    refine ⟨by omega, by omega, ⟨by omega, by simp; omega, by simp; omega, ?_⟩, ?_⟩
    · rw [List.drop_drop, List.drop_drop] at rest ⊢
      rw [show i + 1 + (runs[k]!.at - (i + 1) + runs[k]!.removed) = i + (runs[k]!.at - i + runs[k]!.removed) by omega,
        show j + 1 + (runs[k]!.at - (i + 1) + runs[k]!.added) = j + (runs[k]!.at - i + runs[k]!.added) by omega]
      exact rest
    · rw [← w, weave, weave]
      simp only [List.drop_drop]
      rw [show i + 1 + (runs[k]!.at - (i + 1) + runs[k]!.removed) = i + (runs[k]!.at - i + runs[k]!.removed) by omega,
        show j + 1 + (runs[k]!.at - (i + 1) + runs[k]!.added) = j + (runs[k]!.at - i + runs[k]!.added) by omega,
        show i + 1 + (runs[k]!.at - (i + 1)) = i + (runs[k]!.at - i) by omega,
        show j + 1 + (runs[k]!.at - (i + 1)) = j + (runs[k]!.at - i) by omega, drop_at a i hi, e, List.take_succ_cons]
      simp
  · have none : runs.toList.drop k = [] := List.drop_eq_nil_of_le (by simpa using hk)
    unfold wovenTo
    rw [none] at w ⊢
    refine ⟨by omega, by omega, trivial, ?_⟩
    rw [← w, weave, weave, drop_at a i hi]
    simp

/-- Every block before run `k` is read. -/
theorem wovenIn_start (a b : Array String) (runs : Array BlockRun) (picked : Std.HashSet Int) (k i j : Nat)
    (out : Array String) (h : wovenTo a b runs picked k i j out) (hk : k < runs.size)
    (stop : ¬ (decide (i < runs[k]!.at) && decide (i < a.size)) = true) :
    wovenIn a b runs picked k i j 0 0 out := by
  obtain ⟨_, inB, f, w⟩ := h
  have inB := inB hk
  rw [runs_at runs k hk] at f w
  obtain ⟨le, ha, hb, rest⟩ := f
  simp only [List.length_drop, Array.length_toList] at ha hb
  simp only [Bool.and_eq_true, decide_eq_true_eq] at stop
  have e : runs[k]!.at = i := by omega
  rw [weave] at w
  simp only [List.drop_drop, e, Nat.sub_self, Nat.zero_add, List.take_zero, List.nil_append, Nat.add_zero] at rest w ha hb
  refine ⟨by omega, by omega, by omega, by omega, by omega, ?_, ?_⟩
  · simpa only [Nat.sub_zero, e] using rest
  · rw [← w]
    simp only [Nat.sub_zero, e, List.append_assoc]

theorem wovenIn_gone (a b : Array String) (runs : Array BlockRun) (picked : Std.HashSet Int) (k i j gone : Nat)
    (out : Array String) (h : wovenIn a b runs picked k i j gone 0 out) (more : gone < runs[k]!.removed)
    (hi : i < a.size) :
    wovenIn a b runs picked k (i + 1) j (gone + 1) 0 (if picked.contains (k : Int) then out else out.push a[i]!) := by
  obtain ⟨_, _, hat, ha, hb, rest, w⟩ := h
  have e : i + 1 + (runs[k]!.removed - (gone + 1)) = i + (runs[k]!.removed - gone) := by omega
  refine ⟨by omega, by omega, by omega, by omega, hb, by rw [e]; exact rest, ?_⟩
  rw [e, ← w]
  cases picked.contains (k : Int) with
  | true => simp
  | false =>
    simp only [Bool.false_eq_true, ite_false]
    rw [drop_at a i hi, show runs[k]!.removed - gone = runs[k]!.removed - (gone + 1) + 1 by omega, List.take_succ_cons]
    simp

/-- Every old block of the run is read. -/
theorem wovenIn_turn (a b : Array String) (runs : Array BlockRun) (picked : Std.HashSet Int) (k i j gone : Nat)
    (out : Array String) (h : wovenIn a b runs picked k i j gone 0 out)
    (stop : ¬ (decide (gone < runs[k]!.removed) && decide (i < a.size)) = true) :
    wovenIn a b runs picked k i j runs[k]!.removed 0 out := by
  simp only [Bool.and_eq_true, decide_eq_true_eq] at stop
  have : gone = runs[k]!.removed := by
    have := h.1
    have := h.2.2.2.1
    omega
  rw [← this]
  exact h

theorem wovenIn_come (a b : Array String) (runs : Array BlockRun) (picked : Std.HashSet Int) (k i j come : Nat)
    (out : Array String) (h : wovenIn a b runs picked k i j runs[k]!.removed come out) (more : come < runs[k]!.added)
    (hj : j < b.size) :
    wovenIn a b runs picked k i (j + 1) runs[k]!.removed (come + 1)
      (if picked.contains (k : Int) then out.push b[j]! else out) := by
  obtain ⟨_, _, hat, ha, hb, rest, w⟩ := h
  have e : j + 1 + (runs[k]!.added - (come + 1)) = j + (runs[k]!.added - come) := by omega
  refine ⟨by omega, by omega, hat, ha, by omega, by rw [e]; exact rest, ?_⟩
  rw [e, ← w]
  cases picked.contains (k : Int) with
  | false => simp
  | true =>
    simp only [ite_true]
    rw [drop_at b j hj, show runs[k]!.added - come = runs[k]!.added - (come + 1) + 1 by omega, List.take_succ_cons]
    simp

/-- The whole run is read. -/
theorem wovenTo_next (a b : Array String) (runs : Array BlockRun) (picked : Std.HashSet Int) (k i j come : Nat)
    (out : Array String) (h : wovenIn a b runs picked k i j runs[k]!.removed come out)
    (stop : ¬ (decide (come < runs[k]!.added) && decide (j < b.size)) = true) :
    wovenTo a b runs picked (k + 1) i j out := by
  obtain ⟨_, _, hat, ha, hb, rest, w⟩ := h
  simp only [Bool.and_eq_true, decide_eq_true_eq] at stop
  have e : runs[k]!.added - come = 0 := by omega
  simp only [Nat.sub_self, Nat.add_zero] at hat
  simp only [e, Nat.sub_self, Nat.add_zero, List.take_zero, ite_self, List.append_nil, ← hat] at rest w
  exact ⟨by omega, by omega, rest, w⟩

theorem woven_end (a b : Array String) (runs : Array BlockRun) (picked : Std.HashSet Int) (i j : Nat)
    (out : Array String) (h : wovenTo a b runs picked runs.size i j out) (stop : ¬ i < a.size) :
    out = woven a b runs picked := by
  have w := h.2.2.2
  rw [List.drop_eq_nil_of_le (as := runs.toList) (by simp), weave, List.drop_eq_nil_of_le (by simpa using stop),
    List.append_nil] at w
  rw [woven, ← w]

theorem woven_none (a b : Array String) (runs : Array BlockRun) (picked : Std.HashSet Int) (f : fits a b runs)
    (h : nonePicked runs picked) : woven a b runs picked = a := by
  rw [woven, weave_none picked runs.toList _ _ 0 0 f fun l hl => by simpa using h l (by simpa using hl)]

theorem woven_all (a b : Array String) (runs : Array BlockRun) (picked : Std.HashSet Int) (d : isDiff a b runs)
    (h : allPicked runs picked) : woven a b runs picked = b := by
  rw [woven, weave_all picked runs.toList _ _ 0 0 d fun l hl => by simpa using h l (by simpa using hl)]

theorem isDiffFrom_fits (rs : List BlockRun) : ∀ (a b : List String) (pos : Nat), isDiffFrom a b pos rs →
    fitsFrom a b pos rs := by
  induction rs with
  | nil => intros; trivial
  | cons r rs ih => exact fun a b pos ⟨h1, h2, h3, _, h⟩ => ⟨h1, h2, h3, ih _ _ _ h⟩
