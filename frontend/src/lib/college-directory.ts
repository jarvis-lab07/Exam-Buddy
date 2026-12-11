export interface CollegeRegionGroup {
  region: string;
  colleges: string[];
}

export const ADD_NEW_COLLEGE_OPTION = "➕ Add New College / University...";

export const COLLEGE_GROUPS: CollegeRegionGroup[] = [
  {
    region: "Shirpur (Dhule District, Maharashtra)",
    colleges: [
      "R. C. Patel Institute of Technology, Shirpur (RCPIT)",
      "SVKM's NMIMS MPSTME University Campus, Shirpur",
      "R. C. Patel Institute of Pharmaceutical Education & Research (RCPIPER), Shirpur",
      "R. C. Patel Arts, Commerce & Science College, Shirpur",
      "H. R. Patel Institute of Pharmaceutical Education & Research, Shirpur",
      "SVKM's School of Pharmacy & Technology Management, Shirpur",
      "Government Polytechnic, Shirpur",
      "R. C. Patel Educational Complex & Polytechnic, Shirpur",
    ],
  },
  {
    region: "Dhule City & District",
    colleges: [
      "SSVPS's Bapu Saheb Shivajirao Deore College of Engineering, Dhule",
      "SVKM's Institute of Technology, Dhule",
      "Gangamai College of Engineering, Nagaon, Dhule",
      "Government Polytechnic, Dhule",
      "Jaihind Senior College & Institute of Technology, Dhule",
      "Zulal Bhilajirao Patil (Z. B. Patil) College, Dhule",
      "SSVPS's B.S.S.D. Polytechnic, Dhule",
      "Government Medical College (GMC), Dhule",
      "ACPM Medical College & Hospital, Dhule",
      "Gangamai Institute of Pharmacy, Nagaon, Dhule",
      "M. D. Palesha Commerce College, Dhule",
      "K. V. T. R. Ayurveda College, Dhule",
      "DBATU Affiliated Engineering Colleges (Dhule & Shirpur)",
      "KBCNMU Affiliated Colleges (Dhule & Shirpur)",
    ],
  },
  {
    region: "Jalgaon & Nandurbar (North Maharashtra / KBCNMU)",
    colleges: [
      "Government College of Engineering, Jalgaon (GCOEJ)",
      "SSBT's College of Engineering & Technology, Bambhori, Jalgaon",
      "Godavari College of Engineering, Jalgaon",
      "G. H. Raisoni Institute of Engineering & Business Management, Jalgaon",
      "Kavayitri Bahinabai Chaudhari North Maharashtra University (KBCNMU), Jalgaon",
      "Moolji Jaitha (M. J.) College, Jalgaon",
      "Government Medical College (GMC), Jalgaon",
      "Government Polytechnic, Jalgaon",
      "D. N. Patel College of Engineering, Shahada, Nandurbar",
      "P. S. G. V. P. Mandal's Arts, Science & Commerce College, Shahada",
      "Government Polytechnic, Nandurbar",
      "Government Medical College (GMC), Nandurbar",
    ],
  },
  {
    region: "Nashik, Pune, Mumbai & Major Institutes",
    colleges: [
      "K. K. Wagh Institute of Engineering Education & Research, Nashik",
      "MET Bhujbal Knowledge City, Nashik",
      "Sandip Institute of Technology & Research Centre (SITRC), Nashik",
      "MVPS's KBT College of Engineering, Nashik",
      "VJTI Mumbai",
      "COEP Tech University, Pune",
      "DBATU Lonere (Main Campus)",
      "Sardar Patel Institute of Technology (SPIT), Mumbai",
      "PICT Pune",
      "VIT Pune",
      "PCCOE Pune",
      "MIT-WPU, Pune",
      "Walchand College of Engineering, Sangli",
      "IIT Bombay",
      "VNIT Nagpur",
    ],
  },
];

export const ALL_REGIONAL_COLLEGES: string[] = COLLEGE_GROUPS.flatMap((g) => g.colleges);
