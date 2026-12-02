-- Menú inicial del Bufé criollo con PRECIOS DE EJEMPLO en soles (S/).
-- Usa INSERT IGNORE: solo carga lo que falta, así no pisa los cambios hechos luego desde el panel admin.

-- CÓMO AGREGAR MÁS COSAS (sin tocar el código):
--  * Nueva sección de bandejas: una fila en menu_categories con kind = 'porcion'
--    (main = 1 si sus platos van a la división grande, hot = 1 si humean).
--    Sale sola como pestaña, en el orden de `sort`.
--  * Nueva sección del estante (bebidas, postres…): kind = 'extra'.
--  * Nuevo plato: una fila en menu_items con su categoría, precio, la imagen de la
--    bandeja (image) y la de la porción vista desde arriba (portion_image).
--    serve = 'pieza' si se sirve entero (pollo, huevo…), 'esparcido' si toma la forma
--    de la división (arroces, guisos). hot = NULL usa lo de la categoría.
--  * Si una sección tiene más de 8 platos, aparecen flechas para pasar de página.
--  * available = 0 oculta un producto sin borrarlo.
INSERT IGNORE INTO menu_categories (id, name, kind, main, hot, sort) VALUES
  ('bases',        'Bases',        'porcion', 0, 1, 1),
  ('fondos',       'Fondos',       'porcion', 1, 1, 2),
  ('marinos',      'Marinos',      'porcion', 1, 0, 3),
  ('guarniciones', 'Guarniciones', 'porcion', 0, 0, 4),
  ('cremas',       'Cremas',       'crema',   0, 0, 5),
  ('entradas',     'Entradas',     'extra',   0, 0, 6),
  ('bebidas',      'Refrescos',    'extra',   0, 0, 7),
  ('gaseosas',     'Gaseosas',     'extra',   0, 0, 8),
  ('postres',      'Postres',      'extra',   0, 0, 9);

INSERT IGNORE INTO menu_items (id, category_id, name, price, icon, image, portion_image, color, sort) VALUES
  -- Fondos
  ('lomo_saltado',     'fondos', 'Lomo saltado',      14.00, '🥩', '/img/bufe/bandejas/lomo_saltado.webp',     '/img/bufe/porciones/lomo_saltado.webp',     NULL, 1),
  ('aji_de_gallina',   'fondos', 'Ají de gallina',    11.00, '🍛', '/img/bufe/bandejas/aji_de_gallina.webp',   '/img/bufe/porciones/aji_de_gallina.webp',   NULL, 2),
  ('seco_de_res',      'fondos', 'Seco de res',       13.00, '🍲', '/img/bufe/bandejas/seco_de_res.webp',      '/img/bufe/porciones/seco_de_res.webp',      NULL, 3),
  ('pollo_a_la_brasa', 'fondos', 'Pollo a la brasa',  12.00, '🍗', '/img/bufe/bandejas/pollo_a_la_brasa.webp', '/img/bufe/porciones/pollo_a_la_brasa.webp', NULL, 4),
  ('chicharron',       'fondos', 'Chicharrón',        13.00, '🥓', '/img/bufe/bandejas/chicharron.webp',       '/img/bufe/porciones/chicharron.webp',       NULL, 5),
  ('arroz_con_pollo',  'fondos', 'Arroz con pollo',   10.00, '🍚', '/img/bufe/bandejas/arroz_con_pollo.webp',  '/img/bufe/porciones/arroz_con_pollo.webp',  NULL, 6),
  ('carapulcra',       'fondos', 'Carapulcra',        11.00, '🥘', '/img/bufe/bandejas/carapulcra.webp',       '/img/bufe/porciones/carapulcra.webp',       NULL, 7),
  ('cau_cau',          'fondos', 'Cau cau',           10.00, '🍲', '/img/bufe/bandejas/cau_cau.webp',          '/img/bufe/porciones/cau_cau.webp',          NULL, 8),
  -- Bases
  ('arroz_blanco',     'bases', 'Arroz blanco',       3.00, '🍚', '/img/bufe/bandejas/arroz_blanco.webp',     '/img/bufe/porciones/arroz_blanco.webp',     NULL, 1),
  ('arroz_con_choclo', 'bases', 'Arroz con choclo',   4.00, '🌽', '/img/bufe/bandejas/arroz_con_choclo.webp', '/img/bufe/porciones/arroz_con_choclo.webp', NULL, 2),
  ('tacu_tacu',        'bases', 'Tacu tacu',          6.00, '🫘', '/img/bufe/bandejas/tacu_tacu.webp',        '/img/bufe/porciones/tacu_tacu.webp',        NULL, 3),
  ('frejoles',         'bases', 'Frejoles',           5.00, '🫘', '/img/bufe/bandejas/frejoles.webp',         '/img/bufe/porciones/frejoles.webp',         NULL, 4),
  ('papa_sancochada',  'bases', 'Papa sancochada',    3.00, '🥔', '/img/bufe/bandejas/papa_sancochada.webp',  '/img/bufe/porciones/papa_sancochada.webp',  NULL, 5),
  ('yuca_frita',       'bases', 'Yuca frita',         4.00, '🍟', '/img/bufe/bandejas/yuca_frita.webp',       '/img/bufe/porciones/yuca_frita.webp',       NULL, 6),
  ('camote',           'bases', 'Camote',             3.00, '🍠', '/img/bufe/bandejas/camote.webp',           '/img/bufe/porciones/camote.webp',           NULL, 7),
  ('platano_frito',    'bases', 'Plátano frito',      4.00, '🍌', '/img/bufe/bandejas/platano_frito.webp',    '/img/bufe/porciones/platano_frito.webp',    NULL, 8),
  -- Marinos (hot y serve se ajustan abajo)
  ('ceviche_pescado',     'marinos', 'Ceviche de pescado',     18.00, '🐟', '/img/bufe/bandejas/ceviche_pescado.webp',     '/img/bufe/porciones/ceviche_pescado.webp',     NULL, 1),
  ('ceviche_mixto',       'marinos', 'Ceviche mixto',          22.00, '🦐', '/img/bufe/bandejas/ceviche_mixto.webp',       '/img/bufe/porciones/ceviche_mixto.webp',       NULL, 2),
  ('arroz_con_mariscos',  'marinos', 'Arroz con mariscos',     18.00, '🥘', '/img/bufe/bandejas/arroz_con_mariscos.webp',  '/img/bufe/porciones/arroz_con_mariscos.webp',  NULL, 3),
  ('jalea',               'marinos', 'Jalea',                  24.00, '🦑', '/img/bufe/bandejas/jalea.webp',               '/img/bufe/porciones/jalea.webp',               NULL, 4),
  ('chicharron_pescado',  'marinos', 'Chicharrón de pescado',  18.00, '🐠', '/img/bufe/bandejas/chicharron_pescado.webp',  '/img/bufe/porciones/chicharron_pescado.webp',  NULL, 5),
  ('sudado_pescado',      'marinos', 'Sudado de pescado',      20.00, '🍲', '/img/bufe/bandejas/sudado_pescado.webp',      '/img/bufe/porciones/sudado_pescado.webp',      NULL, 6),
  ('tiradito',            'marinos', 'Tiradito',               18.00, '🐟', '/img/bufe/bandejas/tiradito.webp',            '/img/bufe/porciones/tiradito.webp',            NULL, 7),
  -- Guarniciones
  ('salsa_criolla',    'guarniciones', 'Salsa criolla',       2.00, '🧅', '/img/bufe/bandejas/salsa_criolla.webp',    '/img/bufe/porciones/salsa_criolla.webp',    NULL, 1),
  ('choclo',           'guarniciones', 'Choclo',              3.00, '🌽', '/img/bufe/bandejas/choclo.webp',           '/img/bufe/porciones/choclo.webp',           NULL, 2),
  ('papa_huancaina',   'guarniciones', 'Papa a la huancaína', 6.00, '🥔', '/img/bufe/bandejas/papa_huancaina.webp',   '/img/bufe/porciones/papa_huancaina.webp',   NULL, 3),
  ('causa',            'guarniciones', 'Causa',               6.00, '🥑', '/img/bufe/bandejas/causa.webp',            '/img/bufe/porciones/causa.webp',            NULL, 4),
  ('ensalada_criolla', 'guarniciones', 'Ensalada criolla',    3.00, '🥗', '/img/bufe/bandejas/ensalada_criolla.webp', '/img/bufe/porciones/ensalada_criolla.webp', NULL, 5),
  ('ocopa',            'guarniciones', 'Ocopa',               6.00, '🌿', '/img/bufe/bandejas/ocopa.webp',            '/img/bufe/porciones/ocopa.webp',            NULL, 6),
  ('tamal',            'guarniciones', 'Tamal',               5.00, '🫔', '/img/bufe/bandejas/tamal.webp',            '/img/bufe/porciones/tamal.webp',            NULL, 7),
  ('huevo_frito',      'guarniciones', 'Huevo frito',         2.50, '🍳', '/img/bufe/bandejas/huevo_frito.webp',      '/img/bufe/porciones/huevo_frito.webp',      NULL, 8),
  -- Cremas (gratis)
  ('aji_polleria', 'cremas', 'Ají de pollería', 0, NULL, '/img/bufe/cremas/aji_polleria.webp', '/img/bufe/cremas/pote_aji_polleria.webp', '#f2c230', 1),
  ('crema_ocopa',  'cremas', 'Ocopa',        0, NULL, '/img/bufe/cremas/crema_ocopa.webp',  '/img/bufe/cremas/pote_crema_ocopa.webp',  '#9a9a3c', 2),
  ('huancaina',    'cremas', 'Huancaína',    0, NULL, '/img/bufe/cremas/huancaina.webp',    '/img/bufe/cremas/pote_huancaina.webp',    '#f1d27a', 3),
  ('rocoto',       'cremas', 'Rocoto',       0, NULL, '/img/bufe/cremas/rocoto.webp',       '/img/bufe/cremas/pote_rocoto.webp',       '#d63a2c', 4),
  -- Entradas
  ('ceviche',      'entradas', 'Ceviche',       15.00, '🐟', '/img/bufe/entradas/ceviche.webp',      NULL, NULL, 1),
  ('papa_rellena', 'entradas', 'Papa rellena',   6.00, '🥔', '/img/bufe/entradas/papa_rellena.webp', NULL, NULL, 2),
  ('causa_limena', 'entradas', 'Causa limeña',   9.00, '🥑', '/img/bufe/entradas/causa_limena.webp', NULL, NULL, 3),
  ('sopa_criolla', 'entradas', 'Sopa criolla',  12.00, '🍜', '/img/bufe/entradas/sopa_criolla.webp', NULL, NULL, 4),
  -- Refrescos (vaso y jarra de 1 L)
  ('chicha_vaso',    'bebidas', 'Chicha morada (vaso)',  4.00, '🍇', '/img/bufe/bebidas/chicha_vaso.webp',    NULL, NULL, 1),
  ('chicha_jarra',   'bebidas', 'Chicha morada (jarra)', 15.00, '🍇', '/img/bufe/bebidas/chicha_jarra.webp',   NULL, NULL, 2),
  ('limonada_vaso',  'bebidas', 'Limonada (vaso)',       4.00, '🍋', '/img/bufe/bebidas/limonada_vaso.webp',  NULL, NULL, 3),
  ('limonada_jarra', 'bebidas', 'Limonada (jarra)',      14.00, '🍋', '/img/bufe/bebidas/limonada_jarra.webp', NULL, NULL, 4),
  ('maracuya_vaso',  'bebidas', 'Maracuyá (vaso)',       4.00, '🥭', '/img/bufe/bebidas/maracuya_vaso.webp',  NULL, NULL, 5),
  ('maracuya_jarra', 'bebidas', 'Maracuyá (jarra)',      15.00, '🥭', '/img/bufe/bebidas/maracuya_jarra.webp', NULL, NULL, 6),
  ('pina_vaso',      'bebidas', 'Piña (vaso)',           4.00, '🍍', '/img/bufe/bebidas/pina_vaso.webp',      NULL, NULL, 7),
  ('pina_jarra',     'bebidas', 'Piña (jarra)',          14.00, '🍍', '/img/bufe/bebidas/pina_jarra.webp',     NULL, NULL, 8),
  -- Gaseosas y agua (botella personal)
  ('inca_kola',            'gaseosas', 'Inca Kola',            3.50, '🥤', '/img/bufe/gaseosas/inca_kola.webp',            NULL, NULL, 1),
  ('inca_kola_zero',       'gaseosas', 'Inca Kola Zero',       3.50, '🥤', '/img/bufe/gaseosas/inca_kola_zero.webp',       NULL, NULL, 2),
  ('coca_cola',            'gaseosas', 'Coca-Cola',            3.50, '🥤', '/img/bufe/gaseosas/coca_cola.webp',            NULL, NULL, 3),
  ('coca_cola_sin_azucar', 'gaseosas', 'Coca-Cola Sin Azúcar', 3.50, '🥤', '/img/bufe/gaseosas/coca_cola_sin_azucar.webp', NULL, NULL, 4),
  ('fanta',                'gaseosas', 'Fanta',                3.50, '🥤', '/img/bufe/gaseosas/fanta.webp',                NULL, NULL, 5),
  ('sprite',               'gaseosas', 'Sprite',               3.50, '🥤', '/img/bufe/gaseosas/sprite.webp',               NULL, NULL, 6),
  ('agua_san_luis',        'gaseosas', 'Agua San Luis',        2.50, '💧', '/img/bufe/gaseosas/agua_san_luis.webp',        NULL, NULL, 7),
  ('agua_san_mateo',       'gaseosas', 'Agua San Mateo',       2.50, '💧', '/img/bufe/gaseosas/agua_san_mateo.webp',       NULL, NULL, 8),
  -- Postres
  ('mazamorra_morada', 'postres', 'Mazamorra morada',    5.00, '🍮', '/img/bufe/bebidas/mazamorra_morada.webp', NULL, NULL, 1),
  ('arroz_con_leche',  'postres', 'Arroz con leche',     5.00, '🍚', '/img/bufe/bebidas/arroz_con_leche.webp',  NULL, NULL, 2),
  ('suspiro_limena',   'postres', 'Suspiro a la limeña', 7.00, '🍨', '/img/bufe/bebidas/suspiro_limena.webp',   NULL, NULL, 3),
  ('picarones',        'postres', 'Picarones',           9.00, '🍩', '/img/bufe/bebidas/picarones.webp',        NULL, NULL, 4);

-- Las divisiones (zones) dependen de la imagen del plato: se sincronizan siempre.
INSERT INTO plates (id, name, short_name, price, image, zones, sort) VALUES
  ('plato_2', 'Plato de 2 divisiones', '2 div.', 0, '/img/bufe/platos/plato_2.webp',
   '[{"x":0.29,"y":0.49,"w":0.37,"h":0.72},{"x":0.71,"y":0.49,"w":0.37,"h":0.72}]', 1),
  ('plato_3', 'Plato de 3 divisiones', '3 div.', 0, '/img/bufe/platos/plato_3.webp',
   '[{"x":0.5,"y":0.69,"w":0.7,"h":0.38},{"x":0.3,"y":0.29,"w":0.33,"h":0.31},{"x":0.7,"y":0.29,"w":0.33,"h":0.31}]', 2),
  ('plato_4', 'Plato de 4 divisiones', '4 div.', 0, '/img/bufe/platos/plato_4.webp',
   '[{"x":0.5,"y":0.7,"w":0.66,"h":0.38},{"x":0.2,"y":0.37,"w":0.21,"h":0.27},{"x":0.5,"y":0.25,"w":0.3,"h":0.26},{"x":0.8,"y":0.37,"w":0.21,"h":0.27}]', 3),
  ('plato_5', 'Plato de 5 divisiones', '5 div.', 0, '/img/bufe/platos/plato_5.webp',
   '[{"x":0.5,"y":0.5,"w":0.32,"h":0.32},{"x":0.26,"y":0.28,"w":0.3,"h":0.28},{"x":0.74,"y":0.28,"w":0.3,"h":0.28},{"x":0.26,"y":0.73,"w":0.3,"h":0.28},{"x":0.74,"y":0.73,"w":0.3,"h":0.28}]', 4),
  ('plato_abanico_5', 'Plato abanico de 5 divisiones', 'Abanico', 0, '/img/bufe/platos/plato_abanico_5.webp',
   '[{"x":0.5,"y":0.71,"w":0.68,"h":0.36},{"x":0.17,"y":0.37,"w":0.19,"h":0.21},{"x":0.38,"y":0.21,"w":0.21,"h":0.19},{"x":0.62,"y":0.21,"w":0.21,"h":0.19},{"x":0.83,"y":0.37,"w":0.19,"h":0.21}]', 5),
  ('plato_ovalado_4', 'Fuente ovalada de 4 divisiones', 'Fuente', 0, '/img/bufe/platos/plato_ovalado_4.webp',
   '[{"x":0.3,"y":0.5,"w":0.35,"h":0.74},{"x":0.7,"y":0.23,"w":0.33,"h":0.21},{"x":0.7,"y":0.47,"w":0.33,"h":0.19},{"x":0.7,"y":0.74,"w":0.33,"h":0.23}]', 6)
ON DUPLICATE KEY UPDATE zones = VALUES(zones);

-- Cremas renombradas (Ají amarillo -> Ají de pollería, Huacatay -> Ocopa) y con potecito.
-- Los INSERT IGNORE no tocan filas existentes, así que se actualizan aquí.
DELETE FROM menu_items WHERE id IN ('aji_amarillo', 'huacatay');
UPDATE menu_items SET portion_image = '/img/bufe/cremas/pote_huancaina.webp' WHERE id = 'huancaina';
UPDATE menu_items SET portion_image = '/img/bufe/cremas/pote_rocoto.webp' WHERE id = 'rocoto';

-- Nuevo orden de las pestañas (Bases, Fondos, Marinos, Guarniciones) y qué secciones
-- van a la división grande / humean, para bases creadas antes de estas columnas.
UPDATE menu_categories SET sort = 1, main = 0, hot = 1 WHERE id = 'bases' AND sort = 2;
UPDATE menu_categories SET sort = 2, main = 1, hot = 1 WHERE id = 'fondos' AND sort = 1;
UPDATE menu_categories SET sort = 4 WHERE id = 'guarniciones' AND sort = 3;
UPDATE menu_categories SET sort = 5 WHERE id = 'cremas'   AND sort = 4;
UPDATE menu_categories SET sort = 6 WHERE id = 'entradas' AND sort = 5;
UPDATE menu_categories SET sort = 7 WHERE id = 'bebidas'  AND sort = 6;
UPDATE menu_categories SET sort = 8 WHERE id = 'gaseosas' AND sort = 7;
UPDATE menu_categories SET sort = 9 WHERE id = 'postres'  AND sort = 8;

-- Platos que se sirven enteros (no toman la forma de la división)
UPDATE menu_items SET serve = 'pieza'
 WHERE id IN ('pollo_a_la_brasa', 'chicharron', 'tacu_tacu', 'huevo_frito', 'choclo', 'tamal', 'causa',
              'camote', 'papa_sancochada', 'platano_frito', 'yuca_frita', 'papa_huancaina', 'ocopa',
              'jalea', 'chicharron_pescado', 'tiradito')
   AND serve = 'esparcido';
-- Marinos calientes (los ceviches y el tiradito son fríos)
UPDATE menu_items SET hot = 1 WHERE id IN ('arroz_con_mariscos', 'jalea', 'chicharron_pescado', 'sudado_pescado') AND hot IS NULL;

-- Las bandejas del menú original ya traen sus fotos vaciándose (_medio/_poco/_vacio)
UPDATE menu_items SET levels = 1 WHERE image LIKE '/img/bufe/bandejas/%' AND levels = 0;
