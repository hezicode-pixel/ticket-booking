export const config = {
    port: process.env.PORT || 3001,
    databaseURL: process.env.DATABASE_URL || "postgresql://ticket_admin:admin@123@localhost:5432/ticket_booking",
};