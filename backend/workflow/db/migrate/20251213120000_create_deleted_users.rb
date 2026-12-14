# Users whose account was deleted (user.deleted): their workflows are purged and
# their remaining access tokens are refused.
class CreateDeletedUsers < ActiveRecord::Migration[8.1]
  def change
    create_table :deleted_users, id: false do |t|
      t.uuid :user_id, null: false, primary_key: true
      t.datetime :deleted_at, null: false
    end
  end
end
