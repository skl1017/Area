# This file is auto-generated from the current state of the database. Instead
# of editing this file, please use the migrations feature of Active Record to
# incrementally modify your database, and then regenerate this schema definition.
#
# This file is the source Rails uses to define your schema when running `bin/rails
# db:schema:load`. When creating a new database, `bin/rails db:schema:load` tends to
# be faster and is potentially less error prone than running all of your
# migrations from scratch. Old migrations may fail to apply correctly if those
# migrations use external dependencies or application code.
#
# It's strongly recommended that you check this file into your version control system.

ActiveRecord::Schema[8.1].define(version: 2025_12_13_120000) do
  # These are extensions that must be enabled in order to support this database
  enable_extension "pg_catalog.plpgsql"

  create_table "catalog_snapshots", primary_key: "catalog_hash", id: :string, force: :cascade do |t|
    t.jsonb "catalog", null: false
    t.jsonb "translations", null: false
    t.datetime "announced_at", null: false
    t.datetime "received_at", null: false
    t.index ["announced_at"], name: "index_catalog_snapshots_on_announced_at", order: :desc
  end

  create_table "deleted_users", primary_key: "user_id", id: :uuid, default: nil, force: :cascade do |t|
    t.datetime "deleted_at", null: false
  end

  create_table "outbox", id: :uuid, default: -> { "gen_random_uuid()" }, force: :cascade do |t|
    t.string "exchange", null: false
    t.string "routing_key", null: false
    t.jsonb "payload", default: {}, null: false
    t.datetime "created_at", default: -> { "CURRENT_TIMESTAMP" }, null: false
    t.datetime "sent_at"
    t.index ["created_at"], name: "index_outbox_pending", where: "(sent_at IS NULL)"
  end

  create_table "workflow_versions", primary_key: ["workflow_id", "version"], force: :cascade do |t|
    t.uuid "workflow_id", null: false
    t.integer "version", null: false
    t.jsonb "definition", default: {}, null: false
    t.string "catalog_hash"
    t.datetime "created_at", default: -> { "CURRENT_TIMESTAMP" }, null: false
  end

  create_table "workflows", id: :uuid, default: -> { "gen_random_uuid()" }, force: :cascade do |t|
    t.uuid "user_id", null: false
    t.string "name", limit: 80, null: false
    t.integer "active_version", default: 1, null: false
    t.boolean "enabled", default: false, null: false
    t.string "status", default: "ready", null: false
    t.datetime "deleted_at"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["user_id", "updated_at", "id"], name: "index_workflows_on_user_pagination", order: { updated_at: :desc, id: :desc }, where: "(deleted_at IS NULL)"
  end

  add_foreign_key "workflow_versions", "workflows", on_delete: :cascade
end
