import express, { Request, Response, NextFunction } from "express";
import cors from "cors";
import helmet from "helmet";
import morgan from "morgan";
import dotenv from "dotenv";
import connectDB from "./config/db.js";
import authRoutes from "./routes/authRoutes.js";
import userRoutes from "./routes/userRoutes.js";
import opdRoutes from "./routes/opdRoutes.js";
import ipdRoutes from "./routes/ipdRoutes.js";
import diagnosticsRoutes from "./routes/diagnosticsRoutes.js";
import pharmacyRoutes from "./routes/pharmacyRoutes.js";

dotenv.config();

const app = express();
const PORT = process.env.PORT || 5000;
const NODE_ENV = process.env.NODE_ENV || "development";

// Security headers
app.use(helmet());

// CORS — restrict origins in production via CORS_ORIGIN env var
const allowedOrigins = process.env.CORS_ORIGIN
  ? process.env.CORS_ORIGIN.split(",").map((o) => o.trim())
  : ["http://localhost:5173"];

app.use(
  cors({
    origin: allowedOrigins,
    credentials: true,
  })
);

// HTTP request logging
app.use(morgan(NODE_ENV === "production" ? "combined" : "dev"));

// Body parsing with size guard. Pharmacy bills / purchase invoices can carry
// many rows, so that prefix gets a larger limit (parsed first; the global
// parser then skips the already-parsed body).
app.use("/api/pharmacy", express.json({ limit: "256kb" }));
app.use(express.json({ limit: "10kb" }));
app.use(express.urlencoded({ extended: false, limit: "10kb" }));

// Routes
app.use("/api/auth", authRoutes);
app.use("/api/users", userRoutes);
app.use("/api/opd", opdRoutes);
app.use("/api/ipd", ipdRoutes);
app.use("/api/diagnostics", diagnosticsRoutes);
app.use("/api/pharmacy", pharmacyRoutes);

app.get("/", (_req, res) => {
  res.json({ status: "ok", message: "Hospital Backend is running" });
});

// 404
app.use((_req, res) => {
  res.status(404).json({ success: false, message: "Route not found" });
});

// Global error handler
// eslint-disable-next-line @typescript-eslint/no-unused-vars
app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
  console.error(err.stack);
  res.status(500).json({
    success: false,
    message: NODE_ENV === "production" ? "Internal server error" : err.message,
  });
});

connectDB().then(() => {
  app.listen(PORT, () => {
    console.log(`Server running on port ${PORT} [${NODE_ENV}]`);
  });
});
