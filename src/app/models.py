from sqlmodel import Field, SQLModel, UniqueConstraint


class Restaurant(SQLModel, table=True):
    id: int | None = Field(default=None, primary_key=True)
    name: str = Field(unique=True)
    macro_table_link: str
    macro_table_format: str
    notes: str
    menu_link: str


class Food(SQLModel, table=True):
    __table_args__ = (
        UniqueConstraint(
            "restaurant_id", "food_name", "size", name="uq_food_restaurant_name_size"
        ),
    )

    id: int | None = Field(default=None, primary_key=True)
    food_name: str
    size: str | None = Field(default=None)
    restaurant_id: int = Field(foreign_key="restaurant.id", index=True)
    kcal_in_portion: float
    protein_in_portion: float
    fats_in_portion: float
    carbs_in_portion: float
    # No longer in the chain's current source (macros.csv `outdated` column).
    obsolete: bool = Field(default=False)
