import LemmaScript

/-! The ways up a tree given by each node's parent, for the proofs about a mind map (docs/pdd-kit.md). -/

/-- Where `n` steps up from `x` lead: `x` itself for 0, then its parent, and so on; none past the top. -/
def wayUp (up : String → Option String) (x : String) : Nat → Option String
  | 0 => some x
  | n + 1 => (wayUp up x n).bind up

/-- Going up from `x`, one comes back to `x`. -/
def onRing (up : String → Option String) (x : String) : Prop := ∃ n, wayUp up x (n + 1) = some x

theorem wayUp_add (up : String → Option String) (x : String) (m n : Nat) :
    wayUp up x (m + n) = (wayUp up x m).bind fun y => wayUp up y n := by
  induction n with
  | zero => cases wayUp up x m <;> simp [wayUp]
  | succ n ih =>
    rw [← Nat.add_assoc, wayUp, ih]
    cases wayUp up x m <;> simp [wayUp]

theorem wayUp_none (up : String → Option String) (x : String) (m n : Nat) (h : wayUp up x m = none) (le : m ≤ n) :
    wayUp up x n = none := by
  obtain ⟨d, rfl⟩ := Nat.exists_eq_add_of_le le
  simp [wayUp_add, h]

/-- Every node one comes past on a ring is on it. -/
theorem onRing_past (up : String → Option String) (x y : String) (n k : Nat) (h : wayUp up x (n + 1) = some x)
    (past : wayUp up x k = some y) : onRing up y := by
  refine ⟨n, ?_⟩
  have one := wayUp_add up x k (n + 1)
  have other := wayUp_add up x (n + 1) k
  rw [past] at one
  rw [h] at other
  simp only [Option.bind_some] at one other
  rw [← one, Nat.add_comm, other, past]

/-- A ring is no longer than there are nodes that hang from something. -/
theorem onRing_short (up : String → Option String) (nodes : Array String) (all : ∀ x, up x ≠ none → x ∈ nodes)
    (x : String) (h : onRing up x) : ∃ n, n < nodes.size ∧ wayUp up x (n + 1) = some x := by
  classical
  let m := Nat.find h
  have hm : wayUp up x (m + 1) = some x := Nat.find_spec h
  have least : ∀ k, k < m → wayUp up x (k + 1) ≠ some x := fun k hk => Nat.find_min h hk
  refine ⟨m, ?_, hm⟩
  have there : ∀ k, k ≤ m → ∃ z, wayUp up x k = some z ∧ z ∈ nodes := by
    intro k hk
    cases hz : wayUp up x k with
    | none => rw [wayUp_none up x k (m + 1) hz (by omega)] at hm; cases hm
    | some z =>
      refine ⟨z, rfl, all z fun no => ?_⟩
      have : wayUp up x (k + 1) = none := by simp [wayUp, hz, no]
      rw [wayUp_none up x (k + 1) (m + 1) this (by omega)] at hm
      cases hm
  have apart : ∀ i j, i < j → j ≤ m → wayUp up x i ≠ wayUp up x j := by
    intro i j hij hj e
    apply least (i + (m - j)) (by omega)
    rw [show i + (m - j) + 1 = i + (m + 1 - j) by omega, wayUp_add, e, ← wayUp_add, Nat.add_sub_cancel' (by omega)]
    exact hm
  have card : (Finset.range (m + 1)).card ≤ nodes.toList.toFinset.card := by
    apply Finset.card_le_card_of_injOn (fun k => (wayUp up x k).getD "")
    · intro k hk
      obtain ⟨z, hz, hin⟩ := there k (by have : k < m + 1 := by simpa using hk
                                         omega)
      simpa [hz] using hin
    · intro i hi j hj e
      have hi' : i < m + 1 := by simpa using hi
      have hj' : j < m + 1 := by simpa using hj
      obtain ⟨a, ha, _⟩ := there i (by omega)
      obtain ⟨b, hb, _⟩ := there j (by omega)
      have ab : a = b := by simpa [ha, hb] using e
      rcases Nat.lt_trichotomy i j with l | l | l
      · exact absurd (by rw [ha, hb, ab]) (apart i j l (by omega))
      · exact l
      · exact absurd (by rw [ha, hb, ab]) (apart j i l (by omega))
  have := List.toFinset_card_le nodes.toList
  simp only [Finset.card_range, Array.length_toList] at *
  omega

/-- A ring of `up` is one of `up'` when they agree all along it. -/
theorem onRing_same (up up' : String → Option String) (x : String) (n : Nat) (h : wayUp up x (n + 1) = some x)
    (same : ∀ k y, k ≤ n → wayUp up x k = some y → up y = up' y) : onRing up' x := by
  refine ⟨n, ?_⟩
  have : ∀ k, k ≤ n + 1 → wayUp up' x k = wayUp up x k := by
    intro k
    induction k with
    | zero => intro _; rfl
    | succ k ih =>
      intro hk
      rw [wayUp, wayUp, ih (by omega)]
      cases hy : wayUp up x k with
      | none => rfl
      | some y => simp [same k y (by omega) hy]
  rw [this _ (Nat.le_refl _), h]

/-! What a walk up from a node has found so far, for the loops that look for a ring. -/

/-- `steps` steps up from `x` lead to `at`, or, once `pastTop`, nowhere; `back`: that is `x` again, for the first time. -/
def walkedUp (up : String → Option String) (x «at» : String) (pastTop back : Bool) (steps : Nat) : Prop :=
  wayUp up x steps = (if pastTop then none else some «at») ∧
  (back = true → 0 < steps ∧ pastTop = false ∧ «at» = x) ∧
  (back = false → ∀ k, k < steps → wayUp up x (k + 1) ≠ some x)

theorem walkedUp_start (up : String → Option String) (x : String) : walkedUp up x x false false 0 :=
  ⟨rfl, by simp, fun _ k hk => absurd hk (by omega)⟩

theorem walkedUp_top (up : String → Option String) (x «at» : String) (steps : Nat)
    (h : walkedUp up x «at» false false steps) (none : up «at» = none) : walkedUp up x «at» true false (steps + 1) := by
  have top : wayUp up x (steps + 1) = Option.none := by simp [wayUp, h.1, none]
  refine ⟨by simpa using top, by simp, fun _ k hk => ?_⟩
  rcases Nat.lt_succ_iff_lt_or_eq.1 hk with l | rfl
  · exact h.2.2 rfl k l
  · rw [top]; simp

theorem walkedUp_step (up : String → Option String) (x «at» p : String) (steps : Nat)
    (h : walkedUp up x «at» false false steps) (some : up «at» = some p) :
    walkedUp up x p false (decide (p = x)) (steps + 1) := by
  have next : wayUp up x (steps + 1) = Option.some p := by simp [wayUp, h.1, some]
  refine ⟨by simpa using next, fun e => ⟨by omega, rfl, by simpa using e⟩, fun e k hk => ?_⟩
  rcases Nat.lt_succ_iff_lt_or_eq.1 hk with l | rfl
  · exact h.2.2 rfl k l
  · rw [next]
    simpa using e

/-- The walk stopped, so its answer is right. -/
theorem walkedUp_end (up : String → Option String) (nodes : Array String) (all : ∀ x, up x ≠ none → x ∈ nodes)
    (x «at» : String) (pastTop back : Bool) (steps : Nat) (h : walkedUp up x «at» pastTop back steps)
    (stop : pastTop = true ∨ back = true ∨ nodes.size ≤ steps) : back = true ↔ onRing up x := by
  constructor
  · intro yes
    obtain ⟨pos, top, here⟩ := h.2.1 yes
    refine ⟨steps - 1, ?_⟩
    rw [Nat.sub_add_cancel pos, h.1, top, here]
    simp
  · intro ring
    by_contra no
    have no : back = false := by simpa using no
    obtain ⟨n, short, round⟩ := onRing_short up nodes all x ring
    rcases stop with top | yes | long
    · by_cases early : n < steps
      · exact h.2.2 no n early round
      · rw [wayUp_none up x steps (n + 1) (by simpa [top] using h.1) (by omega)] at round
        cases round
    · simp [no] at yes
    · exact h.2.2 no n (by omega) round

/-! How many nodes are not in a set yet: what makes the loops that only add to one end. -/

def notIn (nodes : Array String) (out : Std.HashSet String) : Nat := nodes.toList.countP fun x => !out.contains x

theorem notIn_insert (nodes : Array String) (out : Std.HashSet String) (x : String) (node : x ∈ nodes)
    (new : out.contains x = false) : notIn nodes (out.insert x) < notIn nodes out := by
  have node : x ∈ nodes.toList := by simpa using node
  unfold notIn
  generalize nodes.toList = l at node
  have le : ∀ l : List String, l.countP (fun y => !(out.insert x).contains y) ≤ l.countP fun y => !out.contains y := by
    intro l
    apply List.countP_mono_left
    intro y _ hy
    simp only [Std.HashSet.contains_insert, Bool.not_eq_true', Bool.or_eq_false_iff] at hy
    simpa using hy.2
  induction l with
  | nil => cases node
  | cons a l ih =>
    rw [List.countP_cons, List.countP_cons]
    by_cases e : a = x
    · subst e
      have := le l
      have now : (out.insert a).contains a = true := by simp
      rw [now, new]
      simp only [Bool.not_true, Bool.not_false, ite_true, Bool.false_eq_true, ite_false]
      omega
    · have := ih ((List.mem_cons.1 node).resolve_left fun h => e h.symm)
      have same : (out.insert x).contains a = out.contains a := by
        simp [Std.HashSet.contains_insert, Ne.symm e]
      rw [same]
      omega

/-! Looking at the nodes round and round, until each was looked at since the last change. -/

/-- Of the nodes from `i` on, round and round, all but the next `toLook` are fine. -/
def roundOf (nodes : Array String) (fine : String → Prop) (i toLook : Nat) : Prop :=
  ∀ d, toLook ≤ d → d < nodes.size → fine nodes[(i + d) % nodes.size]!

theorem roundOf_start (nodes : Array String) (fine : String → Prop) (i : Nat) : roundOf nodes fine i nodes.size :=
  fun d h h' => absurd h (by omega)

/-- One node on. -/
theorem roundOf_step (nodes : Array String) (fine : String → Prop) (i toLook : Nat) (hi : i < nodes.size)
    (pos : 0 < toLook) (h : roundOf nodes fine i toLook) (this : fine nodes[i]!) :
    roundOf nodes fine (if i + 1 = nodes.size then 0 else i + 1) (toLook - 1) := by
  intro d hd hd'
  have on : ((if i + 1 = nodes.size then 0 else i + 1) + d) % nodes.size = (i + (d + 1)) % nodes.size := by
    split
    · rename_i e
      rw [show i + (d + 1) = nodes.size + d by omega, Nat.add_mod_left, Nat.zero_add]
    · rw [show i + 1 + d = i + (d + 1) by omega]
  rw [on]
  by_cases last : d + 1 = nodes.size
  · rw [last, Nat.add_mod_right, Nat.mod_eq_of_lt hi]
    exact this
  · exact h (d + 1) (by omega) (by omega)

theorem roundOf_all (nodes : Array String) (fine : String → Prop) (i : Nat) (hi : i < nodes.size ∨ nodes.size = 0)
    (h : roundOf nodes fine i 0) (x : String) (there : x ∈ nodes) : fine x := by
  obtain ⟨k, hk, e⟩ := Array.getElem_of_mem there
  have := h ((k + nodes.size - i) % nodes.size) (by omega) (Nat.mod_lt _ (by omega))
  rw [Nat.add_mod_mod, show i + (k + nodes.size - i) = k + nodes.size by omega, Nat.add_mod_right, Nat.mod_eq_of_lt hk,
    getElem!_pos nodes k hk, e] at this
  exact this

/-- What gets less with every node looked at, and with every one added. -/
def toSettleIn (nodes : Array String) (out : Std.HashSet String) (toLook : Nat) : Nat :=
  notIn nodes out * (nodes.size + 1) + toLook

theorem toSettleIn_more (nodes : Array String) (out : Std.HashSet String) (toLook : Nat) (x : String) (node : x ∈ nodes)
    (new : out.contains x = false) : toSettleIn nodes (out.insert x) nodes.size < toSettleIn nodes out toLook := by
  have := notIn_insert nodes out x node new
  unfold toSettleIn
  have : (notIn nodes (out.insert x) + 1) * (nodes.size + 1) ≤ notIn nodes out * (nodes.size + 1) :=
    Nat.mul_le_mul_right _ this
  rw [Nat.add_mul] at this
  omega

theorem toSettleIn_less (nodes : Array String) (out : Std.HashSet String) (toLook : Nat) (pos : 0 < toLook) :
    toSettleIn nodes out (toLook - 1) < toSettleIn nodes out toLook := by
  unfold toSettleIn
  omega
