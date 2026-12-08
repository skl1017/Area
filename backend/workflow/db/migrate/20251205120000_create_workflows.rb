class CreateWorkflows < ActiveRecord::Migration[8.1]
  def change
    create_table :workflows, id: :uuid do |t|
      t.uuid :user_id, null: false
      t.string :name, null: false, limit: 80
      t.integer :active_version, null: false, default: 1
      t.boolean :enabled, null: false, default: false
      t.string :status, null: false, default: "ready"
      t.datetime :deleted_at
      t.timestamps
    end

    add_index :workflows, [ :user_id, :updated_at, :id ], order: { updated_at: :desc, id: :desc },
                                                       where: "deleted_at IS NULL",
                                                       name: "index_workflows_on_user_pagination"

    create_table :workflow_versions, primary_key: [ :workflow_id, :version ] do |t|
      t.uuid :workflow_id, null: false
      t.integer :version, null: false
      t.jsonb :definition, null: false, default: {}
      t.string :catalog_hash
      t.datetime :created_at, null: false, default: -> { "CURRENT_TIMESTAMP" }
    end

    add_foreign_key :workflow_versions, :workflows, on_delete: :cascade

    reversible do |dir|
      dir.up do
        execute <<~SQL.squish
          CREATE OR REPLACE FUNCTION workflow_versions_prevent_update()
          RETURNS TRIGGER AS $$
          BEGIN
            RAISE EXCEPTION 'workflow_versions are immutable';
          END;
          $$ LANGUAGE plpgsql;

          CREATE TRIGGER workflow_versions_immutable
          BEFORE UPDATE ON workflow_versions
          FOR EACH ROW EXECUTE PROCEDURE workflow_versions_prevent_update();
        SQL
      end

      dir.down do
        execute "DROP TRIGGER IF EXISTS workflow_versions_immutable ON workflow_versions"
        execute "DROP FUNCTION IF EXISTS workflow_versions_prevent_update()"
      end
    end
  end
end
