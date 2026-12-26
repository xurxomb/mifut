/* colores.js · la camiseta de cada equipo: ESPN manda el mismo gris para casi todos.
   id de ESPN: [color, segundo color, dibujo]
   dibujo: s rayas verticales · h franjas horizontales · d banda en diagonal · m mitades · c franja central · (nada) liso */
window.Colores = (() => {
  const K = {
    83: ['004d98', 'a50044', 's'], 84: ['d8102a', '111111'], 85: ['7fbdeb'], 86: ['e9e7e1', 'febe10'], 87: ['0a8a4b'],
    88: ['0073c5', 'f3f5f7', 's'], 89: ['0063ad', 'f3f5f7', 's'], 90: ['0a6cc0', 'f3f5f7', 's'], 91: ['1b4aa0'], 92: ['0a4fa3'],
    93: ['e32522', 'f5f3f1', 's'], 94: ['f18200'], 95: ['6d2c91', 'f3f1f5', 's'], 96: ['0a5cb8', 'f3f5f7', 's'], 97: ['c8102e', '0a1f44'],
    98: ['ffdf00', '1d5fbf'], 99: ['1d8fd6', 'f3f5f7', 's'], 101: ['efefec', 'e1251b', 'd'], 102: ['ffdd3c'], 104: ['8e1f2f', 'f0bc42'],
    110: ['0b45b5', '101317', 's'], 114: ['12a0d7'], 124: ['fde100', '111111'], 132: ['dc052d'], 134: ['efefec', 'e32219', 'h'],
    142: ['e30613', 'efefec', 'm'], 148: ['ed1c24', 'f3f1f1', 's'], 160: ['0b2a5b', 'da291c', 'c'], 166: ['d81e13'], 175: ['e2131b', 'ffd800', 's'],
    243: ['d91a21'], 244: ['0a9b4c', 'f3f7f4', 's'], 245: ['0a5fb4'], 359: ['ef0107'], 360: ['da291c'], 362: ['7a003c', '95bfe5'],
    364: ['c8102e'], 382: ['6cabdd'], 432: ['a90432', 'fdb912', 'm'], 436: ['163962', 'ffed00', 's'], 437: ['00428c', 'f3f5f7', 's'],
    493: ['f58220', '15110e', 'h'], 494: ['d7141a', 'efefec', 'm'], 510: ['0b2e6b'], 521: ['2a8fd4'], 570: ['0a6fbf', '101317', 's'],
    887: ['f7d417', '111111'], 1068: ['cb2a24', 'f5f1f0', 's'], 1538: ['004b9d', 'b4053f', 's'], 2250: ['00824b', 'f3f7f4', 'h'],
    2571: ['1b5fb5', 'f3f5f7', 's'], 2572: ['1a4fa0'], 2737: ['b01c2e'], 2922: ['0057b8'], 2980: ['ffe100', '111111'], 3747: ['c8102e', 'f5f1f1', 'h'],
    3748: ['7d1d3f'], 3751: ['0c8f4a', 'f3f7f4', 'c'], 3752: ['1b3e8f', 'a6192e', 's'], 3788: ['d71920', 'f5f1f1', 's'], 3842: ['ffdd00', '005bac'],
    4411: ['1a1c1e', 'efefec', 's'], 4438: ['1a1c1e', 'efefec', 's'], 4515: ['c8102e', '1a1214', 's'], 5413: ['0b3d91', 'a50044', 's'], 5419: ['1a1c1e', 'efefec', 's'],
    5463: ['1d5fbf', 'f3f5f7', 's'], 6832: ['d71920', 'f5f1f1', 's'], 7206: ['c8102e', 'f5f1f1', 's'], 7320: ['0a4da2', 'a50044', 's'],
    8447: ['0b8f45', 'f3f7f4', 's'], 9028: ['efefec', 'e1251b', 'd'], 9449: ['0b8f45', 'f3f7f4', 's'], 9812: ['cd2534', 'f5f1f1', 's'], 10629: ['b0122d'],
    11420: ['dd0741'], 11487: ['1a4b9c', 'f3f5f7', 'm'], 12587: ['1d5fbf'], 12597: ['2a2c2e', 'efefec', 's'], 17534: ['0b5fae', 'f3f5f7', 's'],
    20179: ['1a47a0', 'd0103a', 'm'], 21290: ['0a4da2'], 21922: ['1fa0dc'],
  };
  const SIN = new Set(['4b5563', '000000', '']);   // los grises de relleno de ESPN
  const de = (id, t = {}) => K[id] || [SIN.has((t.c || '').toLowerCase()) ? '56606b' : t.c];
  // el fondo CSS con el dibujo de la camiseta; --kw es el ancho de cada raya
  function camiseta(id, t) {
    const [a, b, p] = de(id, t), A = `#${a}`, B = `#${b}`;
    const tela = p === 's' ? `repeating-linear-gradient(90deg, ${A} 0 var(--kw, 9px), ${B} var(--kw, 9px) calc(var(--kw, 9px) * 2))`
      : p === 'h' ? `repeating-linear-gradient(180deg, ${A} 0 var(--kw, 9px), ${B} var(--kw, 9px) calc(var(--kw, 9px) * 2))`
      : p === 'd' ? `linear-gradient(56deg, ${A} 40%, ${B} 40% 60%, ${A} 60%)`
      : p === 'm' ? `linear-gradient(90deg, ${A} 50%, ${B} 50%)`
      : p === 'c' ? `linear-gradient(90deg, ${A} 34%, ${B} 34% 66%, ${A} 66%)`
      : `linear-gradient(${A}, ${A})`;
    return `linear-gradient(170deg, rgb(255 255 255 / .2), transparent 42%, rgb(0 0 0 / .26)), ${tela}`;
  }
  return { de: (id, t) => `#${de(id, t)[0]}`, camiseta };
})();
