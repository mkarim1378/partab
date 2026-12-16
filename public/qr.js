// Lightweight offline QR Code (Byte mode, EC Level M, Versions 1..10) SVG renderer.
(function (root) {
  const GF_EXP = new Uint8Array(512);
  const GF_LOG = new Uint8Array(256);
  {
    let x = 1;
    for (let i = 0; i < 255; i++) {
      GF_EXP[i] = x;
      GF_LOG[x] = i;
      x <<= 1;
      if (x & 0x100) x ^= 0x11d;
    }
    for (let i = 255; i < 512; i++) GF_EXP[i] = GF_EXP[i - 255];
  }

  function gfMul(a, b) {
    return a === 0 || b === 0 ? 0 : GF_EXP[GF_LOG[a] + GF_LOG[b]];
  }

  function rsGenerator(degree) {
    let poly = [1];
    for (let i = 0; i < degree; i++) {
      const next = new Array(poly.length + 1).fill(0);
      const factor = GF_EXP[i];
      for (let j = 0; j < poly.length; j++) {
        next[j] ^= poly[j];
        next[j + 1] ^= gfMul(poly[j], factor);
      }
      poly = next;
    }
    return poly;
  }

  function rsEncode(data, ecCount) {
    const gen = rsGenerator(ecCount);
    const out = new Uint8Array(data.length + ecCount);
    out.set(data);
    for (let i = 0; i < data.length; i++) {
      const coef = out[i];
      if (coef !== 0) {
        for (let j = 0; j < gen.length; j++) {
          out[i + j] ^= gfMul(gen[j], coef);
        }
      }
    }
    return out.slice(data.length);
  }

  // Versions 1..10 for EC Level M: [totalDataCodewords, ecPerBlock, blocksG1, dataG1, blocksG2, dataG2]
  const VERSION_M = [
    null,
    [16, 10, 1, 16, 0, 0],
    [28, 16, 1, 28, 0, 0],
    [44, 26, 1, 44, 0, 0],
    [64, 18, 2, 32, 0, 0],
    [86, 24, 2, 43, 0, 0],
    [108, 16, 4, 27, 0, 0],
    [124, 18, 4, 31, 0, 0],
    [154, 22, 2, 38, 2, 39],
    [182, 22, 3, 36, 2, 37],
    [216, 26, 4, 43, 1, 44],
  ];

  const ALIGN_POS = [
    null, [], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34],
    [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50],
  ];

  function encodeBits(bytes) {
    let version = 1;
    for (; version <= 10; version++) {
      const cap = VERSION_M[version][0];
      const lenBits = version < 10 ? 8 : 16;
      const neededBytes = Math.ceil((4 + lenBits + bytes.length * 8) / 8);
      if (neededBytes <= cap) break;
    }
    if (version > 10) return null;

    const [totalData, ecPerBlock, b1, d1, b2, d2] = VERSION_M[version];
    const bits = [];
    const pushBits = (val, n) => {
      for (let i = n - 1; i >= 0; i--) bits.push((val >>> i) & 1);
    };

    pushBits(0b0100, 4); // Byte mode
    pushBits(bytes.length, version < 10 ? 8 : 16);
    for (const b of bytes) pushBits(b, 8);

    const maxBits = totalData * 8;
    const term = Math.min(4, maxBits - bits.length);
    pushBits(0, term);
    while (bits.length % 8 !== 0) bits.push(0);

    const codewords = [];
    for (let i = 0; i < bits.length; i += 8) {
      let byte = 0;
      for (let j = 0; j < 8; j++) byte = (byte << 1) | bits[i + j];
      codewords.push(byte);
    }
    const pads = [0xec, 0x11];
    for (let p = 0; codewords.length < totalData; p++) {
      codewords.push(pads[p % 2]);
    }

    const dataBlocks = [];
    const ecBlocks = [];
    let idx = 0;
    for (let i = 0; i < b1; i++) {
      const blk = codewords.slice(idx, idx + d1);
      idx += d1;
      dataBlocks.push(blk);
      ecBlocks.push(rsEncode(blk, ecPerBlock));
    }
    for (let i = 0; i < b2; i++) {
      const blk = codewords.slice(idx, idx + d2);
      idx += d2;
      dataBlocks.push(blk);
      ecBlocks.push(rsEncode(blk, ecPerBlock));
    }

    const finalBytes = [];
    const maxD = Math.max(d1, d2);
    for (let i = 0; i < maxD; i++) {
      for (const blk of dataBlocks) if (i < blk.length) finalBytes.push(blk[i]);
    }
    for (let i = 0; i < ecPerBlock; i++) {
      for (const ec of ecBlocks) finalBytes.push(ec[i]);
    }

    return { version, codewords: finalBytes };
  }

  function buildMatrix(version, codewords) {
    const size = version * 4 + 17;
    const grid = Array.from({ length: size }, () => new Int8Array(size).fill(-1));
    const fixed = Array.from({ length: size }, () => new Uint8Array(size));

    const setFixed = (r, c, val) => {
      if (r < 0 || c < 0 || r >= size || c >= size) return;
      grid[r][c] = val ? 1 : 0;
      fixed[r][c] = 1;
    };

    const drawFinder = (r0, c0) => {
      for (let dr = -1; dr <= 7; dr++) {
        for (let dc = -1; dc <= 7; dc++) {
          const r = r0 + dr;
          const c = c0 + dc;
          if (r < 0 || c < 0 || r >= size || c >= size) continue;
          const inBox = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
          const border = dr === 0 || dr === 6 || dc === 0 || dc === 6;
          const center = dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4;
          setFixed(r, c, inBox && (border || center) ? 1 : 0);
        }
      }
    };

    drawFinder(0, 0);
    drawFinder(0, size - 7);
    drawFinder(size - 7, 0);

    // Alignment patterns
    const pos = ALIGN_POS[version];
    for (const r of pos) {
      for (const c of pos) {
        if (fixed[r][c]) continue;
        for (let dr = -2; dr <= 2; dr++) {
          for (let dc = -2; dc <= 2; dc++) {
            const dark = Math.abs(dr) === 2 || Math.abs(dc) === 2 || (dr === 0 && dc === 0);
            setFixed(r + dr, c + dc, dark ? 1 : 0);
          }
        }
      }
    }

    // Timing patterns
    for (let i = 8; i < size - 8; i++) {
      if (!fixed[6][i]) setFixed(6, i, i % 2 === 0 ? 1 : 0);
      if (!fixed[i][6]) setFixed(i, 6, i % 2 === 0 ? 1 : 0);
    }

    // Dark module & reserve format info
    setFixed(size - 8, 8, 1);
    for (let i = 0; i < 9; i++) {
      if (!fixed[8][i]) setFixed(8, i, 0);
      if (!fixed[i][8]) setFixed(i, 8, 0);
    }
    for (let i = 0; i < 8; i++) {
      if (!fixed[8][size - 1 - i]) setFixed(8, size - 1 - i, 0);
      if (!fixed[size - 1 - i][8]) setFixed(size - 1 - i, 8, 0);
    }
    if (version >= 7) {
      for (let i = 0; i < 6; i++) {
        for (let j = 0; j < 3; j++) {
          setFixed(size - 11 + j, i, 0);
          setFixed(i, size - 11 + j, 0);
        }
      }
    }

    // Place data bits
    const allBits = [];
    for (const cw of codewords) {
      for (let b = 7; b >= 0; b--) allBits.push((cw >>> b) & 1);
    }
    let bitIdx = 0;
    let up = true;
    for (let c = size - 1; c > 0; c -= 2) {
      if (c === 6) c--;
      for (let step = 0; step < size; step++) {
        const r = up ? size - 1 - step : step;
        for (let dc = 0; dc < 2; dc++) {
          const col = c - dc;
          if (!fixed[r][col]) {
            grid[r][col] = bitIdx < allBits.length ? allBits[bitIdx++] : 0;
          }
        }
      }
      up = !up;
    }

    const maskFn = [
      (r, c) => (r + c) % 2 === 0,
      (r) => r % 2 === 0,
      (_r, c) => c % 3 === 0,
      (r, c) => (r + c) % 3 === 0,
      (r, c) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0,
      (r, c) => ((r * c) % 2 + (r * c) % 3) === 0,
      (r, c) => (((r * c) % 2 + (r * c) % 3) % 2) === 0,
      (r, c) => (((r + c) % 2 + (r * c) % 3) % 2) === 0,
    ];

    function applyFormat(mGrid, maskId) {
      // EC Level M = 00
      let data = (0b00 << 3) | maskId;
      let rem = data << 10;
      const gen = 0b10100110111;
      for (let i = 14; i >= 10; i--) {
        if ((rem >>> i) & 1) rem ^= gen << (i - 10);
      }
      const fmt = ((data << 10) | rem) ^ 0b101010000010010;
      const bits = [];
      for (let i = 14; i >= 0; i--) bits.push((fmt >>> i) & 1);

      const coords1 = [
        [8, 0], [8, 1], [8, 2], [8, 3], [8, 4], [8, 5], [8, 7], [8, 8],
        [7, 8], [5, 8], [4, 8], [3, 8], [2, 8], [1, 8], [0, 8],
      ];
      const coords2 = [
        [size - 1, 8], [size - 2, 8], [size - 3, 8], [size - 4, 8],
        [size - 5, 8], [size - 6, 8], [size - 7, 8],
        [8, size - 8], [8, size - 7], [8, size - 6], [8, size - 5],
        [8, size - 4], [8, size - 3], [8, size - 2], [8, size - 1],
      ];
      for (let i = 0; i < 15; i++) {
        mGrid[coords1[i][0]][coords1[i][1]] = bits[i];
        mGrid[coords2[i][0]][coords2[i][1]] = bits[i];
      }

      if (version >= 7) {
        let vRem = version << 12;
        const vGen = 0b1111100100101;
        for (let i = 17; i >= 12; i--) {
          if ((vRem >>> i) & 1) vRem ^= vGen << (i - 12);
        }
        const vInfo = (version << 12) | vRem;
        for (let i = 0; i < 18; i++) {
          const bit = (vInfo >>> i) & 1;
          const a = Math.floor(i / 3);
          const b = (i % 3) + size - 11;
          mGrid[a][b] = bit;
          mGrid[b][a] = bit;
        }
      }
    }

    function penalty(mGrid) {
      let score = 0;
      for (let r = 0; r < size; r++) {
        let runR = 1;
        let runC = 1;
        for (let i = 1; i < size; i++) {
          if (mGrid[r][i] === mGrid[r][i - 1]) runR++;
          else { if (runR >= 5) score += 3 + (runR - 5); runR = 1; }
          if (mGrid[i][r] === mGrid[i - 1][r]) runC++;
          else { if (runC >= 5) score += 3 + (runC - 5); runC = 1; }
        }
        if (runR >= 5) score += 3 + (runR - 5);
        if (runC >= 5) score += 3 + (runC - 5);
      }
      for (let r = 0; r < size - 1; r++) {
        for (let c = 0; c < size - 1; c++) {
          const v = mGrid[r][c];
          if (v === mGrid[r][c + 1] && v === mGrid[r + 1][c] && v === mGrid[r + 1][c + 1]) score += 3;
        }
      }
      return score;
    }

    let bestGrid = null;
    let bestScore = Infinity;
    for (let m = 0; m < 8; m++) {
      const mGrid = grid.map((row, r) =>
        row.map((val, c) => (fixed[r][c] ? val : val ^ (maskFn[m](r, c) ? 1 : 0)))
      );
      applyFormat(mGrid, m);
      const sc = penalty(mGrid);
      if (sc < bestScore) {
        bestScore = sc;
        bestGrid = mGrid;
      }
    }
    return bestGrid;
  }

  function renderQrSvg(text, px = 148) {
    const bytes = new TextEncoder().encode(String(text));
    const encoded = encodeBits(bytes);
    if (!encoded) return '';
    const matrix = buildMatrix(encoded.version, encoded.codewords);
    const n = matrix.length;
    const quiet = 2;
    const full = n + quiet * 2;
    let d = '';
    for (let r = 0; r < n; r++) {
      for (let c = 0; c < n; c++) {
        if (matrix[r][c]) {
          d += `M${c + quiet},${r + quiet}h1v1h-1z`;
        }
      }
    }
    return `<svg width="${px}" height="${px}" viewBox="0 0 ${full} ${full}" xmlns="http://www.w3.org/2000/svg" shape-rendering="crispEdges" role="img" aria-label="کد QR لینک اشتراک"><rect width="${full}" height="${full}" fill="#ffffff" rx="2"/><path d="${d}" fill="#080d1a"/></svg>`;
  }

  root.renderPartabQrSvg = renderQrSvg;
})(typeof globalThis !== 'undefined' ? globalThis : window);
