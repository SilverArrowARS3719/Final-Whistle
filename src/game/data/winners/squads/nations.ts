import type { SquadRow } from '../types'

// Latest national-team call-ups (Wikipedia, autumn 2026). A player who is also in a club squad here
// is the SAME player object (matched by name + nationality), so he can only be picked once.
export const NATIONS: Record<string, SquadRow[]> = {
  spain: [
    ['Unai Simón', 85, 'GK', 'Spain'], ['David Raya', 88, 'GK', 'Spain'], ['Joan García', 86, 'GK', 'Spain'], ['Álvaro Valles', 77, 'GK', 'Spain'],
    ['Aymeric Laporte', 84, 'CB', 'Spain'], ['Marc Cucurella', 86, 'LB,LWB', 'Spain'], ['Pedro Porro', 83, 'RB,RWB', 'Spain'],
    ['Pau Cubarsí', 86, 'CB', 'Spain'], ['Álex Grimaldo', 85, 'LB,LWB', 'Spain'], ['Dean Huijsen', 81, 'CB,RB', 'Spain'],
    ['Marc Pubill', 73, 'RB,RWB', 'Spain'], ['Jacobo Ramón', 76, 'CB', 'Spain'], ['Mikel Merino', 83, 'CM,CDM', 'Spain'],
    ['Pedri', 90, 'CM,CAM', 'Spain'], ['Fabián Ruiz', 86, 'CM,CAM', 'Spain'], ['Martín Zubimendi', 84, 'CDM,CM', 'Spain'],
    ['Álex Baena', 83, 'CAM,LW', 'Spain'], ['Fermín López', 85, 'CAM,CM', 'Spain'], ['Pablo Barrios', 83, 'CM,CDM', 'Spain'],
    ['Marc Roca', 78, 'CDM,CM', 'Spain'], ['Ferran Torres', 84, 'LW,ST', 'Spain'], ['Mikel Oyarzabal', 84, 'ST,LW', 'Spain'],
    ['Nico Williams', 84, 'LW,LM', 'Spain'], ['Lamine Yamal', 90, 'RW,RM', 'Spain'], ['Yeremy Pino', 79, 'RW,LW', 'Spain'],
    ['Víctor Muñoz', 79, 'LW,RW', 'Spain'], ['Roberto Fernández', 68, 'ST', 'Spain'], ['Jorge de Frutos', 71, 'RW,ST', 'Spain'],
  ],
  argentina: [
    ['Emiliano Martínez', 85, 'GK', 'Argentina'], ['Gerónimo Rulli', 80, 'GK', 'Argentina'], ['Juan Musso', 82, 'GK', 'Argentina'],
    ['Santiago Beltrán', 66, 'GK', 'Argentina'], ['Nicolás Tagliafico', 78, 'LB,LWB', 'Argentina'], ['Gonzalo Montiel', 77, 'RB,RWB', 'Argentina'],
    ['Lisandro Martínez', 82, 'CB', 'Argentina'], ['Facundo Medina', 79, 'CB,LB', 'Argentina'], ['Leonardo Balerdi', 79, 'CB', 'Argentina'],
    ['Agustín Giay', 72, 'RB,RWB', 'Argentina'], ['Román Vega', 65, 'LB,CB', 'Argentina'], ['Aarón Anselmino', 72, 'CB', 'Argentina'],
    ['Mariano Troilo', 66, 'CB', 'Argentina'], ['Alexis Mac Allister', 84, 'CM,CDM', 'Argentina'], ['Enzo Fernández', 86, 'CM,CDM', 'Argentina'],
    ['Exequiel Palacios', 83, 'CM,CDM', 'Argentina'], ['Nico Paz', 84, 'CAM,CM', 'Argentina'], ['Valentín Barco', 79, 'LB,LM', 'Argentina'],
    ['Máximo Perrone', 78, 'CM,CDM', 'Argentina'], ['Equi Fernández', 86, 'CDM,CM', 'Argentina'], ['Julián Álvarez', 86, 'ST,LW', 'Argentina'],
    ['Thiago Almada', 78, 'CAM,LW', 'Argentina'], ['Giuliano Simeone', 82, 'RW,ST', 'Argentina'], ['José Manuel López', 74, 'ST', 'Argentina'],
    ['Franco Mastantuono', 77, 'RW,CAM', 'Argentina'], ['Gianluca Prestianni', 75, 'RW,LW', 'Argentina'], ['Santiago Castro', 77, 'ST', 'Argentina'],
    ['Matías Soulé', 80, 'RW,LW', 'Argentina'],
  ],
  morocco: [
    ['Yassine Bounou', 82, 'GK', 'Morocco'], ['Munir Mohamedi', 74, 'GK', 'Morocco'], ['Ahmed Reda Tagnaouti', 68, 'GK', 'Morocco'],
    ['Achraf Hakimi', 88, 'RB,RWB', 'Morocco'], ['Noussair Mazraoui', 80, 'RB,LB', 'Morocco'], ['Nayef Aguerd', 80, 'CB', 'Morocco'],
    ['Issa Diop', 75, 'CB', 'Morocco'], ['Souffian El Karouani', 76, 'LB,LWB', 'Morocco'], ['Redouane Halhal', 66, 'CB', 'Morocco'],
    ['Anass Salah-Eddine', 75, 'LB,RB', 'Morocco'], ['Abdelhamid Aït Boudlal', 81, 'CB', 'Morocco'], ['Ayyoub Bouaddi', 80, 'CM,CDM', 'Morocco'],
    ['Oussama Targhalline', 76, 'CDM,CM', 'Morocco'], ['Bilal El Khannouss', 78, 'CAM,CM', 'Morocco'], ['Neil El Aynaoui', 77, 'CDM,CM', 'Morocco'],
    ['Amine Sbaï', 73, 'LM,LW', 'Morocco'], ['Reda Belahyane', 67, 'CDM,CM', 'Morocco'], ['Brahim Díaz', 81, 'CAM,RW', 'Morocco'],
    ['Gessime Yassine', 64, 'RW,LW', 'Morocco'], ['Abde Ezzalzouli', 81, 'LW,RW', 'Morocco'], ['Youssef En-Nesyri', 80, 'ST', 'Morocco'],
    ['Yassir Zabiri', 60, 'ST', 'Morocco'], ['Ayoub Oufkir', 66, 'LW,LM', 'Morocco'],
  ],
  portugal: [
    ['Diogo Costa', 86, 'GK', 'Portugal'], ['Rui Silva', 81, 'GK', 'Portugal'], ['Samuel Soares', 70, 'GK', 'Portugal'],
    ['Rúben Dias', 87, 'CB', 'Portugal'], ['João Cancelo', 83, 'RB,LB', 'Portugal'], ['Diogo Dalot', 78, 'RB,LB', 'Portugal'],
    ['Renato Veiga', 78, 'CB,CDM', 'Portugal'], ['António Silva', 77, 'CB', 'Portugal'], ['Tomás Araújo', 78, 'CB', 'Portugal'],
    ['Nuno Tavares', 76, 'LB,LWB', 'Portugal'], ['Nuno Mendes', 89, 'LB,LWB', 'Portugal'], ['Bernardo Silva', 84, 'CAM,RW', 'Portugal'],
    ['Bruno Fernandes', 89, 'CAM,CM', 'Portugal'], ['Rúben Neves', 85, 'CDM,CM', 'Portugal'], ['Vitinha', 90, 'CM,CDM', 'Portugal'],
    ['João Palhinha', 82, 'CDM,CM', 'Portugal'], ['João Neves', 88, 'CM,CDM', 'Portugal'], ['Mateus Fernandes', 80, 'CM,CDM', 'Portugal'],
    ['João Félix', 83, 'CAM,LW', 'Portugal'], ['Rafael Leão', 83, 'LW,ST', 'Portugal'], ['Pedro Neto', 81, 'LW,RW', 'Portugal'],
    ['Gonçalo Ramos', 80, 'ST', 'Portugal'], ['Francisco Trincão', 83, 'RW,LW', 'Portugal'], ['Carlos Forbs', 75, 'RW,RM', 'Portugal'],
    ['Fábio Silva', 78, 'ST', 'Portugal'], ['Rodrigo Mora', 77, 'CAM,RW', 'Portugal'], ['Geovany Quenda', 76, 'RW,RB', 'Portugal'],
    ['Cristiano Ronaldo', 84, 'ST', 'Portugal'],
  ],
}
