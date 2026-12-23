;; The blitters take positive pixel dimensions. Offsets and row skips
;; are bytes. The browser checks the full extents and palette before entry.
(module
  (import "jvm" "memory" (memory 1))
  ;; Nearest-neighbor 2x crop of a 640 x 480 source. The destination
  ;; would have been cleared, so a zero source pixel also writes zero.
  (func (export "sky") (param $dst i32) (param $src i32)
    (param $x i32) (param $y i32) (param $width i32) (param $height i32)
    (local $row i32) (local $u i32) (local $end i32) (local $pair v128)
    (local.set $end (i32.add (local.get $x) (local.get $width)))
    (loop $rows
      (local.set $row (i32.add (local.get $src)
        (i32.mul (i32.shr_u (local.get $y) (i32.const 1)) (i32.const 2560))))
      (local.set $u (local.get $x))
      (loop $cols
        ;; A crop can start on the second half of a doubled pixel.
        (if (i32.and (i32.eqz (i32.and (local.get $u) (i32.const 1)))
                     (i32.ge_u (i32.sub (local.get $end) (local.get $u)) (i32.const 4)))
          (then
            (local.set $pair (v128.load64_zero (i32.add (local.get $row)
              (i32.shl (local.get $u) (i32.const 1)))))
            (v128.store (local.get $dst) (i8x16.shuffle 0 1 2 3 0 1 2 3 4 5 6 7 4 5 6 7
              (local.get $pair) (local.get $pair)))
            (local.set $dst (i32.add (local.get $dst) (i32.const 16)))
            (local.set $u (i32.add (local.get $u) (i32.const 4))))
          (else
            (i32.store (local.get $dst) (i32.load (i32.add (local.get $row)
              (i32.shl (i32.shr_u (local.get $u) (i32.const 1)) (i32.const 2)))))
            (local.set $dst (i32.add (local.get $dst) (i32.const 4)))
            (local.set $u (i32.add (local.get $u) (i32.const 1)))))
        (br_if $cols (i32.lt_u (local.get $u) (local.get $end))))
      (local.set $y (i32.add (local.get $y) (i32.const 1)))
      (br_if $rows (local.tee $height (i32.sub (local.get $height) (i32.const 1))))))

  (func (export "indexed") (param $dst i32) (param $src i32) (param $palette i32)
    (param $width i32) (param $height i32) (param $dstSkip i32) (param $srcSkip i32)
    (local $end i32) (local $idx i32)
    (loop $row
      (local.set $end (i32.add (local.get $src) (local.get $width)))
      (loop $col
        (if (i32.ge_u (i32.sub (local.get $end) (local.get $src)) (i32.const 16))
          (then
            ;; Skip transparent terrain in groups. For mixed groups
            ;; advance to the next 16-byte boundary by palette lookup.
            (if (i32.eqz (v128.any_true (v128.load (local.get $src))))
              (then
                (local.set $src (i32.add (local.get $src) (i32.const 16)))
                (local.set $dst (i32.add (local.get $dst) (i32.const 64))))
              (else
                (loop $chunk
                  (if (local.tee $idx (i32.load8_u (local.get $src)))
                    (then (i32.store (local.get $dst)
                      (i32.load (i32.add (local.get $palette) (i32.shl (local.get $idx) (i32.const 2)))))))
                  (local.set $src (i32.add (local.get $src) (i32.const 1)))
                  (local.set $dst (i32.add (local.get $dst) (i32.const 4)))
                  (br_if $chunk (i32.and (local.get $src) (i32.const 15))))))
            (br $col))))
      (if (i32.ne (local.get $src) (local.get $end))
        (then (loop $tail
          (if (local.tee $idx (i32.load8_u (local.get $src)))
            (then (i32.store (local.get $dst)
              (i32.load (i32.add (local.get $palette) (i32.shl (local.get $idx) (i32.const 2)))))))
          (local.set $src (i32.add (local.get $src) (i32.const 1)))
          (local.set $dst (i32.add (local.get $dst) (i32.const 4)))
          (br_if $tail (i32.ne (local.get $src) (local.get $end))))))
      (local.set $src (i32.add (local.get $src) (local.get $srcSkip)))
      (local.set $dst (i32.add (local.get $dst) (local.get $dstSkip)))
      (br_if $row (local.tee $height (i32.sub (local.get $height) (i32.const 1))))))
  (func (export "rgb") (param $dst i32) (param $src i32)
    (param $width i32) (param $height i32) (param $dstSkip i32) (param $srcSkip i32)
    (local $end i32) (local $v v128) (local $p i32)
    (loop $row
      (local.set $end (i32.add (local.get $src) (i32.shl (local.get $width) (i32.const 2))))
      (loop $col
        (if (i32.ge_u (i32.sub (local.get $end) (local.get $src)) (i32.const 16))
          (then
            ;; Keep the old destination only in lanes with a zero source.
            (local.set $v (v128.load (local.get $src)))
            (v128.store (local.get $dst)
              (v128.bitselect (v128.load (local.get $dst)) (local.get $v)
                (i32x4.eq (local.get $v) (i32x4.splat (i32.const 0)))))
            (local.set $src (i32.add (local.get $src) (i32.const 16)))
            (local.set $dst (i32.add (local.get $dst) (i32.const 16)))
            (br $col))))
      (if (i32.ne (local.get $src) (local.get $end))
        (then (loop $tail
          (if (local.tee $p (i32.load (local.get $src))) (then (i32.store (local.get $dst) (local.get $p))))
          (local.set $src (i32.add (local.get $src) (i32.const 4)))
          (local.set $dst (i32.add (local.get $dst) (i32.const 4)))
          (br_if $tail (i32.ne (local.get $src) (local.get $end))))))
      (local.set $src (i32.add (local.get $src) (local.get $srcSkip)))
      (local.set $dst (i32.add (local.get $dst) (local.get $dstSkip)))
      (br_if $row (local.tee $height (i32.sub (local.get $height) (i32.const 1)))))))
