import «article-version-limits.types»

/-- The ids of the parts the `count` newest versions have, each once. -/
def keptParts (versions : Array KeptVersion) (count : Int) : List Int :=
  ((versions.toList.take count.toNat).flatMap fun v => v.parts.toList).eraseDups

/-- Their bytes added up. A part whose size is not known counts as 0. -/
def keptBytes (versions : Array KeptVersion) (sizes : Std.HashMap Int Int) (count : Int) : Int :=
  ((keptParts versions count).map fun p => (sizes.get? p).getD 0).sum

/-! What the loops of `bytesKept` have done so far, for the proof. -/

/-- The parts read: all of the first `i` versions', and the first `j` of version `i`'s. -/
def partsRead (versions : Array KeptVersion) (i j : Nat) : List Int :=
  ((versions.toList.take i).flatMap fun v => v.parts.toList) ++ (versions[i]!).parts.toList.take j

/-- The bytes of these parts, each once. -/
def sizeOfParts (sizes : Std.HashMap Int Int) (parts : List Int) : Int :=
  (parts.eraseDups.map fun p => (sizes.get? p).getD 0).sum

/-- `seen` holds these parts and nothing else. -/
def sawExactly (seen : Std.HashSet Int) (parts : List Int) : Prop :=
  ∀ p, seen.contains p = true ↔ p ∈ parts

theorem partsRead_start (versions : Array KeptVersion) : partsRead versions 0 0 = [] := by
  simp [partsRead]

theorem partsRead_part (versions : Array KeptVersion) (i j : Nat) (h : j < (versions[i]!).parts.size) :
    partsRead versions i (j + 1) = partsRead versions i j ++ [(versions[i]!).parts[j]!] := by
  have h' : j < (versions[i]!).parts.toList.length := by simpa using h
  simp only [partsRead, List.append_assoc]
  rw [List.take_add_one, List.getElem?_eq_getElem h']
  simp [getElem!_pos (versions[i]!).parts j h]

theorem partsRead_version (versions : Array KeptVersion) (i : Nat) (h : i < versions.size) :
    partsRead versions (i + 1) 0 = partsRead versions i (versions[i]!).parts.size := by
  have h' : i < versions.toList.length := by simpa using h
  simp only [partsRead, List.take_zero, List.append_nil]
  rw [List.take_add_one, List.getElem?_eq_getElem h']
  simp [getElem!_pos versions i h, List.take_of_length_le]

theorem sizeOfParts_old (sizes : Std.HashMap Int Int) (parts : List Int) (p : Int) (h : p ∈ parts) :
    sizeOfParts sizes (parts ++ [p]) = sizeOfParts sizes parts := by
  simp [sizeOfParts, List.eraseDups_append, List.removeAll, h]

theorem sizeOfParts_new (sizes : Std.HashMap Int Int) (parts : List Int) (p : Int) (h : p ∉ parts) :
    sizeOfParts sizes (parts ++ [p]) = sizeOfParts sizes parts + (sizes.get? p).getD 0 := by
  have one : [p].eraseDups = [p] := by simp [List.eraseDups_cons]
  simp [sizeOfParts, List.eraseDups_append, List.removeAll, h, one]

theorem keptBytes_read (versions : Array KeptVersion) (sizes : Std.HashMap Int Int) (count : Nat) :
    keptBytes versions sizes count = sizeOfParts sizes (partsRead versions count 0) := by
  simp [keptBytes, keptParts, sizeOfParts, partsRead]

theorem sawExactly_start (versions : Array KeptVersion) :
    sawExactly (∅ : Std.HashSet Int) (partsRead versions 0 0) := by
  simp [sawExactly, partsRead_start]

theorem sizeOfParts_start (sizes : Std.HashMap Int Int) (versions : Array KeptVersion) :
    sizeOfParts sizes (partsRead versions 0 0) = 0 := by
  simp [sizeOfParts, partsRead_start]

theorem sawExactly_new (seen : Std.HashSet Int) (parts : List Int) (p : Int) (h : sawExactly seen parts) :
    sawExactly (seen.insert p) (parts ++ [p]) := by
  intro q
  have := h q
  simp only [Std.HashSet.contains_insert, Bool.or_eq_true, beq_iff_eq, List.mem_append, List.mem_singleton, this]
  constructor
  · rintro (e | m)
    · exact .inr e.symm
    · exact .inl m
  · rintro (m | e)
    · exact .inr m
    · exact .inl e.symm

theorem sawExactly_old (seen : Std.HashSet Int) (parts : List Int) (p : Int) (h : sawExactly seen parts)
    (old : seen.contains p = true) : sawExactly seen (parts ++ [p]) := by
  intro q
  have mem := (h p).1 old
  rw [h q]
  simp only [List.mem_append, List.mem_singleton]
  exact ⟨.inl, fun m => m.elim id fun e => e ▸ mem⟩
