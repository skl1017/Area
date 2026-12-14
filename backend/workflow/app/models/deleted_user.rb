# A user whose account was deleted (user.deleted, doc/api/v0/user.asyncapi.yaml).
# A bare UUID that no longer designates anyone.
class DeletedUser < ApplicationRecord
  self.primary_key = "user_id"
end
