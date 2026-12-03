-- Creates the SQL user and database of one service.
-- psql variables: role, db, password.
-- Kept in a subdirectory so that the image entrypoint does not run it on its own.
CREATE ROLE :"role" LOGIN PASSWORD :'password';
CREATE DATABASE :"db" OWNER :"role";
REVOKE ALL ON DATABASE :"db" FROM PUBLIC;
GRANT CONNECT ON DATABASE :"db" TO :"role";
