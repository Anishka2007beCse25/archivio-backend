
import dotenv from 'dotenv';
import mysql from 'mysql2/promise';

dotenv.config();

const db = mysql.createPool({
    host: process.env.DB_HOST,
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    database: process.env.DB_NAME,
    port: Number(process.env.DB_PORT),

    // SSL configuration for TiDB Cloud Starter
    ssl: {
        minVersion: 'TLSv1.2'
    },

    // Connection pool settings
    waitForConnections: true,
    connectionLimit: 10,
    queueLimit: 0
});

export default db;
