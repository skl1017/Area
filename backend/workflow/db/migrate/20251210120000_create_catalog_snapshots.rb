class CreateCatalogSnapshots < ActiveRecord::Migration[8.1]
  def change
    create_table :catalog_snapshots, id: false do |t|
      t.string :catalog_hash, null: false, primary_key: true
      t.jsonb :catalog, null: false
      t.jsonb :translations, null: false
      # occurredAt of the first announcement of this hash: the newest one is served.
      t.datetime :announced_at, null: false
      t.datetime :received_at, null: false
    end

    add_index :catalog_snapshots, :announced_at, order: { announced_at: :desc }
  end
end
