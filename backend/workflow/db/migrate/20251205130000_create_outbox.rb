class CreateOutbox < ActiveRecord::Migration[8.1]
  def change
    create_table :outbox, id: :uuid do |t|
      t.string :exchange, null: false
      t.string :routing_key, null: false
      t.jsonb :payload, null: false, default: {}
      t.datetime :created_at, null: false, default: -> { "CURRENT_TIMESTAMP" }
      t.datetime :sent_at
    end

    add_index :outbox, :created_at, where: "sent_at IS NULL", name: "index_outbox_pending"
  end
end
