require("dotenv").config();

const express = require("express");
const path = require("path");
const pool = require("./db");

const app = express();
const PORT = process.env.PORT || 3001;

app.use(express.json());
app.use(express.urlencoded({ extended: true}));

app.use(
    express.static(
        path.join(__dirname, "../public")
    )
);

app.get("/", (req, res) => {
    res.send("RAWAH ENTERPRISES Server is running");
});

async function start_server() {
    try {
        await pool.query("SELECT 1");

        console.log("PostgreSQL connected successfully");

        app.listen(PORT, () => {
            console.log(
                `Server running at http://localhost: + PORT`
            );
        });
    } catch (error) {
        console.error(
            "Database connection failed:",
            error.message
        );

        process.exit(1);
    }
}

start_server();