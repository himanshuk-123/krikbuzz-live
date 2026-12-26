import type { Teams } from "../shared/cricket.ts";

// The players are invented on purpose: an AI model cannot mix in real career
// statistics it remembers about them.
export const MATCHES: { id: string; title: string; autoplay: boolean; teams: Teams }[] = [
  {
    id: "demo", title: "Mumbai Mariners v Delhi Falcons", autoplay: true,
    teams: [
      { name: "Mumbai Mariners", short: "MUM", players: ["Arnav Kelkar", "Rohan Bhide", "Kabir Sawant", "Dev Malvankar", "Ishaan Rege", "Nikhil Tandel", "Yash Gharat", "Omkar Pawle", "Farhan Qazi", "Tejas Ubale", "Sahil Koli"] },
      { name: "Delhi Falcons", short: "DEL", players: ["Vihaan Chawdhry", "Karan Sehrawat", "Aditya Bakshi", "Manav Tokas", "Rudra Khurana", "Jatin Lakra", "Armaan Gill", "Pranav Dabas", "Zaid Ansari", "Harsh Rathee", "Lakshay Mann"] },
    ],
  },
  {
    id: "exhibition", title: "Chennai Comets v Kolkata Kites", autoplay: false,
    teams: [
      { name: "Chennai Comets", short: "CHE", players: ["Surya Prakasam", "Ashwath Raman", "Kavin Selvan", "Dinesh Murali", "Naren Velu", "Gokul Sundar", "Arul Mani", "Vetri Anand", "Imran Basha", "Hari Babu", "Mukund Rajan"] },
      { name: "Kolkata Kites", short: "KOL", players: ["Anirban Dutta", "Souvik Paul", "Rishav Sen", "Arka Lahiri", "Debjit Roy", "Sayan Kundu", "Neel Biswas", "Tanmoy Das", "Rafiq Mondal", "Pritam Ghosh", "Subho Nandi"] },
    ],
  },
];
