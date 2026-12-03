-- Esquema de la base de datos de Poke Pal (MySQL 8).
-- La base de datos se crea con el nombre de DB_NAME (npm run db:init).

-- ------------------------------------------------------------
-- Pedidos
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS orders (
  id             INT UNSIGNED NOT NULL AUTO_INCREMENT,
  order_number   VARCHAR(20)  NULL,
  order_kind     VARCHAR(10)  NOT NULL DEFAULT 'nikkei',
  customer_name  VARCHAR(80)  NOT NULL,
  customer_phone VARCHAR(25)  NOT NULL,
  delivery_mode  ENUM('pickup', 'delivery') NOT NULL,
  location       VARCHAR(150) NOT NULL,
  scheduled_for  DATETIME NULL,
  -- delivery: referencia y ubicación que marcó el cliente en el mapa
  address_ref    VARCHAR(150) NULL,
  dest_lat       DECIMAL(9, 6) NULL,
  dest_lng       DECIMAL(9, 6) NULL,
  -- repartidor: hash del enlace que comparte su ubicación y su última posición
  courier_hash   CHAR(64)     NULL,
  courier_lat    DECIMAL(9, 6) NULL,
  courier_lng    DECIMAL(9, 6) NULL,
  courier_at     DATETIME     NULL,
  courier_name   VARCHAR(40)  NULL,
  tip_pct        TINYINT UNSIGNED NOT NULL DEFAULT 0,
  subtotal       DECIMAL(10, 2) NOT NULL,
  delivery_fee   DECIMAL(10, 2) NOT NULL DEFAULT 0,
  tip_amount     DECIMAL(10, 2) NOT NULL DEFAULT 0,
  -- forma de pago (cash | yape | card) y cupón usado
  payment_method VARCHAR(10)  NOT NULL DEFAULT 'cash',
  coupon_code    VARCHAR(20)  NULL,
  discount       DECIMAL(10, 2) NOT NULL DEFAULT 0,
  total          DECIMAL(10, 2) NOT NULL,
  cart_json      MEDIUMTEXT NULL,
  points_used    INT NOT NULL DEFAULT 0,
  points_value   DECIMAL(10, 2) NOT NULL DEFAULT 0,
  points_earned  INT NOT NULL DEFAULT 0,
  points_awarded TINYINT(1) NOT NULL DEFAULT 0,
  review_public  TINYINT(1) NOT NULL DEFAULT 0, -- el dueño la muestra en la tienda
  status         ENUM('pending', 'preparing', 'ready', 'delivered', 'cancelled') NOT NULL DEFAULT 'pending',
  -- hash del código con el que el cliente (aunque no tenga cuenta) sigue su pedido
  track_hash     CHAR(64)     NULL,
  -- calificación del cliente después de recibir su pedido
  rating         TINYINT UNSIGNED NULL,
  rating_comment VARCHAR(300) NULL,
  rated_at       DATETIME     NULL,
  -- platos que la cocina ya marcó como listos ("1,3")
  ready_dishes   VARCHAR(60)  NULL,
  created_at     TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at     TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_orders_number (order_number),
  KEY idx_orders_created (created_at),
  KEY idx_orders_status (status)
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_unicode_ci;

-- item_type: base | ingredient | sauce | side | drink (Nikkei)
--            plate | portion | crema | extra (Bufé criollo)
CREATE TABLE IF NOT EXISTS order_items (
  id          INT UNSIGNED NOT NULL AUTO_INCREMENT,
  order_id    INT UNSIGNED NOT NULL,
  -- plato al que pertenece (1, 2, 3…); NULL = suelto (bebidas, entradas)
  dish        TINYINT UNSIGNED NULL,
  item_type   VARCHAR(20)  NOT NULL,
  item_id     VARCHAR(40)  NOT NULL,
  item_name   VARCHAR(80)  NOT NULL,
  unit_price  DECIMAL(10, 2) NOT NULL,
  quantity    SMALLINT UNSIGNED NOT NULL DEFAULT 1,
  note        VARCHAR(160) NULL,  -- nota del cliente para la cocina (en la línea del plato o bowl)
  PRIMARY KEY (id),
  KEY idx_items_order (order_id),
  CONSTRAINT fk_items_order FOREIGN KEY (order_id) REFERENCES orders (id) ON DELETE CASCADE
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_unicode_ci;

-- ------------------------------------------------------------
-- Menú del Bufé criollo (lo editará el panel admin)
-- ------------------------------------------------------------
-- kind: porcion = va en una división del plato
--       crema   = botella, gratis
--       extra   = se pide por cantidad (entradas, bebidas, gaseosas, postres)
CREATE TABLE IF NOT EXISTS menu_categories (
  id    VARCHAR(30) NOT NULL,
  name  VARCHAR(60) NOT NULL,
  kind  ENUM('porcion', 'crema', 'extra') NOT NULL,
  -- main: sus porciones van primero a la división grande del plato (fondos, marinos…)
  main  TINYINT(1)  NOT NULL DEFAULT 0,
  -- hot: sus porciones humean al servirse (se puede cambiar por producto)
  hot   TINYINT(1)  NOT NULL DEFAULT 0,
  sort  SMALLINT    NOT NULL DEFAULT 0,
  PRIMARY KEY (id)
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS menu_items (
  id            VARCHAR(40)   NOT NULL,
  category_id   VARCHAR(30)   NOT NULL,
  name          VARCHAR(80)   NOT NULL,
  price         DECIMAL(10, 2) NOT NULL DEFAULT 0,
  icon          VARCHAR(16)   NULL,
  image         VARCHAR(200)  NOT NULL,
  portion_image VARCHAR(200)  NULL,
  color         VARCHAR(9)    NULL,
  -- serve: esparcido = toma la forma de la división; pieza = se sirve entera (pollo, huevo…)
  serve         ENUM('esparcido', 'pieza') NOT NULL DEFAULT 'esparcido',
  -- hot: NULL = lo que diga su categoría; 0/1 para forzarlo
  hot           TINYINT(1)    NULL,
  -- porciones del día: NULL = sin límite. stock_left baja con cada pedido.
  stock_total   INT           NULL,
  stock_left    INT           NULL,
  -- levels = 1 si existen las fotos de la bandeja medio vacía, casi vacía y acabada (_medio/_poco/_vacio)
  levels        TINYINT(1)    NOT NULL DEFAULT 0,
  -- Fotos que subió el dueño para cada nivel (si no hay, se usa la generada automáticamente)
  level_medio   VARCHAR(200)  NULL,
  level_poco    VARCHAR(200)  NULL,
  level_vacio   VARCHAR(200)  NULL,
  badge         VARCHAR(20)   NULL,
  available     TINYINT(1)    NOT NULL DEFAULT 1,
  sort          SMALLINT      NOT NULL DEFAULT 0,
  PRIMARY KEY (id),
  KEY idx_items_category (category_id, sort),
  CONSTRAINT fk_items_category FOREIGN KEY (category_id) REFERENCES menu_categories (id)
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_unicode_ci;

-- zones: divisiones del plato en coordenadas normalizadas de la imagen
--        [{ "x": centro, "y": centro, "w": ancho, "h": alto }, ...] (la primera es la principal)
CREATE TABLE IF NOT EXISTS plates (
  id         VARCHAR(40)   NOT NULL,
  name       VARCHAR(80)   NOT NULL,
  short_name VARCHAR(30)   NOT NULL,
  price      DECIMAL(10, 2) NOT NULL DEFAULT 0,
  image      VARCHAR(200)  NOT NULL,
  zones      JSON          NOT NULL,
  available  TINYINT(1)    NOT NULL DEFAULT 1,
  sort       SMALLINT      NOT NULL DEFAULT 0,
  PRIMARY KEY (id)
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_unicode_ci;

-- Clientes con cuenta (usuario y contraseña) para comprar más rápido
CREATE TABLE IF NOT EXISTS customers (
  id             INT UNSIGNED NOT NULL AUTO_INCREMENT,
  username       VARCHAR(30)  NOT NULL,
  password_hash  VARCHAR(200) NOT NULL,
  name           VARCHAR(80)  NOT NULL,
  phone          VARCHAR(25)  NOT NULL,
  delivery_mode  ENUM('pickup', 'delivery') NOT NULL DEFAULT 'pickup',
  location       VARCHAR(150) NULL,
  address_ref    VARCHAR(150) NULL,
  lat            DECIMAL(9, 6) NULL,
  lng            DECIMAL(9, 6) NULL,
  points         INT NOT NULL DEFAULT 0,
  created_at     TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_customers_username (username)
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_unicode_ci;

-- Sesiones de clientes: se guarda solo el hash del token
CREATE TABLE IF NOT EXISTS customer_sessions (
  token_hash   CHAR(64)     NOT NULL,
  customer_id  INT UNSIGNED NOT NULL,
  expires_at   DATETIME     NOT NULL,
  PRIMARY KEY (token_hash),
  KEY idx_sessions_customer (customer_id),
  CONSTRAINT fk_sessions_customer FOREIGN KEY (customer_id) REFERENCES customers (id) ON DELETE CASCADE
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_unicode_ci;

-- Sesiones del panel del dueño (en MySQL para que no se pierdan al reiniciar
-- y funcionen con varios servidores). Se guarda solo el hash del token.
CREATE TABLE IF NOT EXISTS admin_sessions (
  token_hash   CHAR(64)     NOT NULL,
  expires_at   DATETIME     NOT NULL,
  PRIMARY KEY (token_hash),
  KEY idx_admin_sessions_exp (expires_at)
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_unicode_ci;

-- Configuración de la tienda (horario, pausa, Yape, WhatsApp). Valor en JSON.
CREATE TABLE IF NOT EXISTS store_settings (
  k            VARCHAR(40)  NOT NULL,
  v            JSON         NOT NULL,
  updated_at   TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (k)
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_unicode_ci;

-- Cupones de descuento (kind: pct = porcentaje, amount = monto fijo en soles)
CREATE TABLE IF NOT EXISTS coupons (
  code          VARCHAR(20)  NOT NULL,
  kind          ENUM('pct', 'amount') NOT NULL DEFAULT 'pct',
  value         DECIMAL(10, 2) NOT NULL,
  min_subtotal  DECIMAL(10, 2) NOT NULL DEFAULT 0,
  max_uses      INT UNSIGNED NULL,
  uses          INT UNSIGNED NOT NULL DEFAULT 0,
  expires_at    DATETIME     NULL,
  active        TINYINT(1)   NOT NULL DEFAULT 1,
  created_at    TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (code)
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_unicode_ci;

-- Enlaces para que un cliente cambie su contraseña (los crea el dueño; se guarda solo el hash)
CREATE TABLE IF NOT EXISTS customer_resets (
  token_hash   CHAR(64)     NOT NULL,
  customer_id  INT UNSIGNED NOT NULL,
  expires_at   DATETIME     NOT NULL,
  PRIMARY KEY (token_hash),
  KEY idx_resets_customer (customer_id),
  CONSTRAINT fk_resets_customer FOREIGN KEY (customer_id) REFERENCES customers (id) ON DELETE CASCADE
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_unicode_ci;
