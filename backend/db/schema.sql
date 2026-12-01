-- Esquema de la base de datos de pedidos de Poke Pal (MySQL 8).
-- La base de datos se crea con el nombre de DB_NAME (npm run db:init).

CREATE TABLE IF NOT EXISTS orders (
  id             INT UNSIGNED NOT NULL AUTO_INCREMENT,
  order_number   VARCHAR(20)  NULL,
  customer_name  VARCHAR(80)  NOT NULL,
  customer_phone VARCHAR(25)  NOT NULL,
  delivery_mode  ENUM('pickup', 'delivery') NOT NULL,
  location       VARCHAR(150) NOT NULL,
  tip_pct        TINYINT UNSIGNED NOT NULL DEFAULT 0,
  subtotal       DECIMAL(10, 2) NOT NULL,
  delivery_fee   DECIMAL(10, 2) NOT NULL DEFAULT 0,
  tip_amount     DECIMAL(10, 2) NOT NULL DEFAULT 0,
  total          DECIMAL(10, 2) NOT NULL,
  status         ENUM('pending', 'preparing', 'ready', 'delivered', 'cancelled') NOT NULL DEFAULT 'pending',
  created_at     TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at     TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_orders_number (order_number),
  KEY idx_orders_created (created_at),
  KEY idx_orders_status (status)
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS order_items (
  id          INT UNSIGNED NOT NULL AUTO_INCREMENT,
  order_id    INT UNSIGNED NOT NULL,
  item_type   ENUM('base', 'ingredient', 'sauce', 'side', 'drink') NOT NULL,
  item_id     VARCHAR(30)  NOT NULL,
  item_name   VARCHAR(80)  NOT NULL,
  unit_price  DECIMAL(10, 2) NOT NULL,
  quantity    SMALLINT UNSIGNED NOT NULL DEFAULT 1,
  PRIMARY KEY (id),
  KEY idx_items_order (order_id),
  CONSTRAINT fk_items_order FOREIGN KEY (order_id) REFERENCES orders (id) ON DELETE CASCADE
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_unicode_ci;
