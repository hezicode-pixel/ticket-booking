import pg from "pg";

export default async function setup() {
    const admin = new pg.Client({connectionString : "postgres://ticket_admin:admin@123@localhost:5432/ticket_booking"});
    await admin.connect();
    const  {rowCount} = await admin.query("SELECT 1 FROM pg_database WHERE datname= 'tickets_test'")
    if (rowCount === 0) await admin.query ("CREATE DATABASE tickets_test")
    await admin.end();
}