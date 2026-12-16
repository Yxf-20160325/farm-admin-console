-- 多人联机农场扩展表（幂等，可重复执行）
-- 与现有 db.exec 兼容：分号换行分隔多条语句

CREATE TABLE IF NOT EXISTS farm_rooms (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  owner_id BIGINT NOT NULL,
  name VARCHAR(100) NOT NULL DEFAULT '联机农场',
  code VARCHAR(16) UNIQUE NOT NULL,
  max_players INT NOT NULL DEFAULT 4,
  status VARCHAR(16) NOT NULL DEFAULT 'open',
  created_at VARCHAR(40) NOT NULL
);

CREATE TABLE IF NOT EXISTS farm_room_members (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  room_id BIGINT NOT NULL,
  player_id BIGINT NOT NULL,
  joined_at VARCHAR(40) NOT NULL,
  is_host INT NOT NULL DEFAULT 0,
  is_ready INT NOT NULL DEFAULT 0,
  UNIQUE KEY uniq_room_player (room_id, player_id)
);

CREATE TABLE IF NOT EXISTS farm_fields (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  room_id BIGINT NOT NULL,
  player_id BIGINT NOT NULL,
  field_id INT NOT NULL,
  crop_type VARCHAR(32) NOT NULL DEFAULT 'empty',
  level INT NOT NULL DEFAULT 1,
  planted_at VARCHAR(40),
  status VARCHAR(16) NOT NULL DEFAULT 'idle',
  growth INT NOT NULL DEFAULT 0,
  UNIQUE KEY uniq_room_player_field (room_id, player_id, field_id)
);

CREATE TABLE IF NOT EXISTS farm_visits (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  visitor_id BIGINT NOT NULL,
  host_id BIGINT NOT NULL,
  farm_id BIGINT NOT NULL,
  visited_at VARCHAR(40) NOT NULL
);

CREATE INDEX idx_farm_fields_room ON farm_fields(room_id);
CREATE INDEX idx_farm_members_room ON farm_room_members(room_id);
CREATE INDEX idx_farm_rooms_code ON farm_rooms(code);
