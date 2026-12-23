-- Migration 002 : phrase « pourquoi ça te concerne » rendue par l'Extracteur (NULL tant que le contenu n'est pas classé).
ALTER TABLE knowledge_item ADD COLUMN relevance_reason TEXT;
